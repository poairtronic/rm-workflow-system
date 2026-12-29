# Vendor DC Integration Contract (RM ↔ Production) — S2

All `/api/integration/*` endpoints require header: `x-integration-key: <INTEGRATION_API_KEY>`.

Feature flags:
- `INTEGRATION_VENDOR_DC_ENABLED=true` — enables `GET /api/integration/vendors`, `GET /api/integration/dcs`
- `INTEGRATION_VENDOR_REQUEST_ENABLED=true` — enables `/api/integration/vendor-dc-requests/*`, auto-link, multi-select raising
- `INTEGRATION_QC_VERDICT_ENABLED=true` — enables legacy QC verdict fallback
- `VENDOR_DC_V2_ENABLED=true` — enables S2 behavior (`qcMode`, auto-link, part qty, vendor change, `dcLines[]`, `pendingQty`)

---

## 1. `GET /api/integration/vendor-dc-requests/:requestId`

Returns the request, **all linked DC lines** (`dcLines[]`), and remaining **`pendingQty`**.  
All existing fields are kept unchanged. `status` is `"DC_RAISED"` once **any** line exists (`dcLines.length > 0`).

### Response (`200 OK`)
```json
{
  "requestId": "uuid",
  "status": "DC_RAISED",
  "verificationMode": "SINGLE",
  "qcMode": "PRODUCTION",
  "vendorId": "uuid (originally requested vendor)",
  "vendorName": "Original Vendor",
  "rmScId": "uuid | null",
  "scNumber": "SC-2627-001",
  "poNumber": "PO-123 | null",
  "productName": "5/8 Body HM",
  "operationName": "CNC Turning",
  "quantity": 100,
  "pendingQty": 40,
  "dcLines": [
    {
      "dcId": "uuid",
      "dcNumber": "SDC/2627/0042",
      "dcItemId": "uuid",
      "vendorId": "uuid (actual DC vendor — may differ from request vendorId)",
      "vendorName": "Actual Vendor",
      "quantity": 60,
      "dcStatus": "PARTIALLY_RETURNED",
      "returnedQty": 60,
      "qcPendingQty": 20,
      "qcPassedQty": 40,
      "qcRejectedQty": 0
    }
  ],
  "notes": "string | null",
  "dcId": "uuid | null (first linked DC)",
  "dcNumber": "string | null (first linked DC number)",
  "dcItemId": "uuid | null (first linked DC item)",
  "dcStatus": "string | null",
  "totalReturnedQty": 60,
  "qcPendingQty": 20,
  "qcPassedQty": 40,
  "qcRejectedQty": 0,
  "actualReceivedQty": 60,
  "createdAt": "ISO-8601",
  "dcRaisedAt": "ISO-8601 | null",
  "cancelledAt": "ISO-8601 | null",
  "dcLineClosed": false,
  "rmVerdictRecord": null,
  "reworkCycles": [
    {
      "reworkRef": "uuid",
      "parentReworkRef": "uuid | null",
      "rmReworkItemId": "uuid",
      "status": "PENDING_ACK | MARKED_OKAY | RE_DISPATCHED | QC_PENDING | PARTIALLY_RETURNED | PASSED | FAILED_REWORK | CLOSED_NO_REWORK",
      "quantity": 10,
      "reworkDcId": "uuid | null",
      "reworkDcNumber": "SDC/2627/0050 | null",
      "reworkVendorId": "uuid | null (actual rework DC vendor)",
      "reworkVendorName": "string | null",
      "suggestedVendorId": "uuid | null (Production's chosen vendor from rmVendorId)",
      "suggestedVendorName": "string | null",
      "vendorChanged": false,
      "dispatchedAt": "ISO-8601 | null",
      "totalReturnedQty": 0,
      "qcPendingQty": 0,
      "qcPassedQty": 0,
      "qcRejectedQty": 0
    }
  ]
}
```

Notes:
- `pendingQty = max(0, quantity - sum(dcLines[].quantity))`.
- If RM changes the vendor when raising a DC or auto-links a DC with a different vendor, the actual vendor is reported per line in `dcLines[].vendorId` and `dcLines[].vendorName`.
- Top-level `totalReturnedQty`, `qcPendingQty`, `qcPassedQty`, `qcRejectedQty`, and `actualReceivedQty` are summed across all linked `dcLines`.
- `dcLineClosed` is **`false`** while any rework is open or merely `RE_DISPATCHED`. A rework item counts as settled only when its status is `CLOSED_NO_REWORK`, or its rework DC / cycle has returned and fully passed/rejected (`qcPendingQty === 0` and `qcPassedQty + qcRejectedQty >= quantity`).
- `vendorChanged` is `true` when RM dispatched the rework to a different vendor than `suggestedVendorId`.

---

## 2. `POST /api/integration/vendor-dc-requests/:requestId/qc-verdict`

Submits a Production QC verdict for a linked DC line (including new-vendor rework DCs linked via `dc_rework_items`).

### Request Body
```json
{
  "verdictId": "uuid (idempotency key)",
  "dcItemId": "uuid (optional when request has 1 line; REQUIRED when request has >1 lines)",
  "action": "PASS | REWORK | CLOSE_NO_REWORK (optional; when set, quantity is used)",
  "quantity": 40,
  "rmVendorId": "uuid (optional; on REWORK, preselects this vendor in RM Rework tab)",
  "passedQty": 40,
  "rejectedQty": 0,
  "remarks": "string | null",
  "qcMode": "PRODUCTION",
  "isFinal": true,
  "reworkRef": "uuid | null",
  "parentReworkRef": "uuid | null"
}
```

### Action Behaviour (S4)
- `PASS`: closes `quantity` (`passedQty = quantity`, `rejectedQty = 0`). Moves the line out of Quality Check and closes the DC when all lines are accounted.
- `REWORK`: moves `quantity` to `qcRejectedQty`, creates a `dc_rework_items` entry (`PENDING_ACK`) in RM's Rework tab with `rmVendorId` preselected (RM may change it; `vendorChanged` reports the change to Production). Same vendor keeps the DC number; new vendor gets a new DC number.
- `CLOSE_NO_REWORK`: moves `quantity` to `qcRejectedQty`, records a terminal `dc_rework_items` entry with status `CLOSED_NO_REWORK` (no rework DC created).
- Legacy requests omitting `action` continue to use `passedQty` and `rejectedQty` unchanged.
- In a set (`HM`/`LM`), target only the failed gauge's `dcItemId`.
- All rework DCs of `PRODUCTION`-QC items (including new-vendor rework DCs) block manual RM QC (`409`).

### Response (`200 OK`)
```json
{
  "verdictId": "uuid",
  "requestId": "uuid",
  "action": "PASS",
  "qcPendingQty": 0,
  "qcPassedQty": 40,
  "qcRejectedQty": 0,
  "dcStatus": "CLOSED"
}
```

### Notable Errors
- `409 DC_ITEM_ID_REQUIRED` — request has multiple linked DC lines and `dcItemId` was omitted.
- `409 DC_ITEM_NOT_FOUND` — `dcItemId` is not linked to `requestId`.
- `409 RM_MODE_REJECTS_VERDICT` — request has `qcMode = "RM"`.
- `409 INSUFFICIENT_QC_PENDING` — `passedQty + rejectedQty > qcPendingQty` on that line.
- `409 VERDICT_PAYLOAD_MISMATCH` — duplicate `verdictId` with a different payload.

---

## 3. `POST /api/integration/vendor-dc-requests/:requestId/link-dc-item`

Links an existing **unlinked** Type 1 (`PRODUCTION_PROCESS_OUTWARD`) DC line to a Production request.  
Guard: `x-integration-key` + `INTEGRATION_VENDOR_REQUEST_ENABLED=true`.

### Request Body
```json
{
  "dcItemId": "uuid"
}
```

### Rules
- Request must exist and must not be `CANCELLED`.
- `dcItemId` must exist, belong to a Type 1 DC, and have `request_id IS NULL`.
- If request has `rmScId`, DC line `scId` must match.
- HM/LM grade tags must match **exactly** (`HM === HM`, `LM === LM`, untagged === untagged).
- DC line quantity must not exceed `pendingQty`. Different vendors **are allowed** and reported via `dcLines[]`.
- Sets `status = "DC_RAISED"` and preserves first linked DC in legacy scalar fields (`dcId`, `dcItemId`, `dcNumber`, `dcRaisedAt`).

### Response (`200 OK`)
Returns the full `GET /api/integration/vendor-dc-requests/:requestId` payload (including updated `pendingQty` and `dcLines[]`).

### Notable Errors
- `404 REQUEST_NOT_FOUND` / `404 DC_ITEM_NOT_FOUND`
- `409 REQUEST_CANCELLED` / `409 DC_ITEM_ALREADY_LINKED` / `409 SC_MISMATCH` / `409 HM_LM_MISMATCH`
- `400 INVALID_DC_TYPE` / `400 QTY_EXCEEDS_REQUEST_PENDING`

---

## 4. `GET /api/integration/dcs`

Returns all Type 1 DCs. Each line item includes `dcItemId` (same as `lineId`) and `requestId` (`uuid | null`).

### Line Item Shape
```json
{
  "lineId": "uuid",
  "dcItemId": "uuid",
  "requestId": "uuid | null",
  "scId": "uuid | null",
  "scNumber": "SC-2627-001",
  "productName": "5/8 Body HM",
  "qtySent": 60,
  "qtyReceived": 40,
  "actualReceivedQty": 60,
  "qcPassedQty": 40,
  "qcRejectedQty": 0
}
```

---

## Auto-Link Rules (Manual Type 1 DC Creation)

Active only when `INTEGRATION_VENDOR_REQUEST_ENABLED=true` and `VENDOR_DC_V2_ENABLED=true`.
- Matches pending / partially-raised requests (`pendingQty > 0`) on the same SC with matching product (**HM/LM exact match**).
- **1 match:** auto-linked.
  - Different vendor: still linked; actual vendor reported in `dcLines[]`.
  - `qty < pendingQty`: part-linked; remainder stays pending.
  - `qty > pendingQty`: rejected (`400 QTY_EXCEEDS_REQUEST_PENDING`) with message to split into `pendingQty` (linked) and `excess` (separate line).
- **>1 matches:** if `vendorId` and exact `pendingQty` identify one request, auto-linked. Otherwise rejected (`409 OPERATION_SELECTION_REQUIRED`) with `candidates[]` so the user picks the operation.
- **0 matches:** plain manual DC line (unchanged).
