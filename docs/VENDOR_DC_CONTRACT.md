# Vendor DC Integration Contract (RM ↔ Production) — S0 Baseline

All `/api/integration/*` endpoints require header: `x-integration-key: <INTEGRATION_API_KEY>` (plus optional `X-Correlation-Id`).

Feature flags:

- `INTEGRATION_VENDOR_DC_ENABLED=true` — enables `GET /api/integration/vendors`, `GET /api/integration/dcs`
- `INTEGRATION_VENDOR_REQUEST_ENABLED=true` — enables `/api/integration/vendor-dc-requests/*`, auto-link, multi-select raising
- `INTEGRATION_QC_VERDICT_ENABLED=true` — enables legacy QC verdict fallback
- `VENDOR_DC_V2_ENABLED=true` — enables V2/S0 behavior (`qcMode`, auto-link, part qty, vendor change, `dcLines[]`, `pendingQty`, `dcLineClosed`, `reworkCycles[]`)

When `VENDOR_DC_V2_ENABLED=false`, Production omits all V2 fields (`qcMode`, `reworkRef`, `parentReworkRef`, `isFinal`) and behaves identically to legacy V1. All new response fields are optional; legacy requests created before V2 keep their saved `SINGLE`/`DUAL` value untouched.

---

## 0. `POST /api/integration/vendor-dc-requests`

Creates (idempotently by `requestId`) a pending vendor DC request in RM.

### Create Request Body

- Required: `requestId` (UUID, idempotency key), `vendorId` (UUID), `scNumber`, `productName`, `operationName`, `quantity`, `verificationMode` (`"SINGLE" | "DUAL"`, compatibility only).
- Optional: `rmScId` (UUID | null), `poNumber` (string | null), `setHalf` (`"HM" | "LM" | null`), `notes` (string | null).
- V2 field (when `VENDOR_DC_V2_ENABLED=true`): `qcMode`: `"PRODUCTION" | "RM"`.
  - Mapping sent by Production: `RM → verificationMode: "SINGLE"`, `PRODUCTION → verificationMode: "DUAL"`.
  - **`qcMode: "BOTH"` is rejected for new requests and new verdicts (`400 INVALID_QC_MODE`).** Existing legacy `BOTH` rows in RM remain readable only via `GET` (`rmVerdictRecord` only; never falls back to `qcPassedQty`/`qcRejectedQty`).

### `POST /api/integration/vendor-dc-requests/:requestId/cancel`

- Before DC raised: RM cancels pending request (`200 OK`); Production clears `pendingQty` and frees all linked pieces.
- After DC raised: RM refuses (`409 DC_ALREADY_RAISED`); Production changes nothing locally.

---

## 1. `GET /api/integration/vendor-dc-requests/:requestId`

Returns the request, **all linked DC lines** (`dcLines[]`), and remaining **`pendingQty`**.  
All existing fields are kept unchanged. `status` is `"DC_RAISED"` once **any** line exists (`dcLines.length > 0`).

### Request Details Response (`200 OK`)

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
      "setHalf": "HM | LM | null",
      "quantity": 60,
      "dcStatus": "PARTIALLY_RETURNED",
      "returnedQty": 60,
      "qcPendingQty": 20,
      "qcPassedQty": 40,
      "qcRejectedQty": 0,
      "actualReceivedQty": 60,
      "dcLineClosed": false,
      "adminClosed": false,
      "adminClosedQty": null,
      "adminClosedAt": null,
      "adminClosedBy": null,
      "adminCloseReason": null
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
      "status": "PENDING_ACK | MARKED_OKAY | RE_DISPATCHED | CLOSED_NO_REWORK | QC_PENDING | PASSED | FAILED_REWORK | PARTIALLY_RETURNED",
      "quantity": 1,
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
- **Admin Closure fields per `dcLines[]` entry (Production-linked DC lines only):** `actualReceivedQty`, `adminClosed`, `adminClosedQty`, `adminClosedAt`, `adminClosedBy`, `adminCloseReason`. `adminClosedQty` is the inwarded quantity passed by Admin Closure and **never** counts toward `actualReceivedQty >= line quantity`. Type 2, Type 3, and unlinked lines remain unchanged.
- **`dcStatus` stays as RM sets it today.** Production closes a line **only** on `dcLineClosed === true`.
- **`dcLineClosed`** is `true` **only** when ALL hold:
  1. `actualReceivedQty >= line quantity` (`adminClosedQty` never counts toward this).
  2. `qcPendingQty === 0`.
  3. Every rework cycle is `PASSED`, `MARKED_OKAY`, or `CLOSED_NO_REWORK`, OR is `FAILED_REWORK` with a later chained cycle (`parentReworkRef`) that meets this rule.
- **`reworkCycles[].status`** allowed values: `PENDING_ACK | MARKED_OKAY | RE_DISPATCHED | CLOSED_NO_REWORK | QC_PENDING | PASSED | FAILED_REWORK | PARTIALLY_RETURNED`. Legacy values `RETURNED` and `CLOSED` are removed.
- **Rework cycle rules:** quantity `1` per cycle; repeat rework chains via `parentReworkRef`; hidden `reworkRef` is never printed on vendor DC printouts; `reworkCycles[]` items missing `reworkRef` are ignored safely with a warning log so polling never fails.
- `vendorChanged` is `true` when RM dispatched the rework to a different vendor than `suggestedVendorId`.

---

## 2. `POST /api/integration/vendor-dc-requests/:requestId/qc-verdict`

Submits a Production QC verdict for a linked DC line (including new-vendor rework DCs linked via `dc_rework_items`).

### Verdict Request Body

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

- **Canonical fields for new Production calls:** `verdictId` (UUID), `dcItemId` (required UUID), `qcMode` (`"PRODUCTION"`, required; `"BOTH"` rejected), `action` (`"PASS" | "REWORK" | "CLOSE_NO_REWORK"`, required), `quantity` (int ≥ 1, required; **must be `1`** when `action = "REWORK"`), `reworkRef` (UUID, required when `action = "REWORK"`), `parentReworkRef` (UUID | null on repeats), optional `rmVendorId` and `remarks`. Legacy payloads omitting `action`/`dcItemId` remain accepted during transition.
- **Note on `qc-verdict` response:** canonical shape returns `dcItemId` and `dcLineClosed` alongside `qcPendingQty`, `qcPassedQty`, `qcRejectedQty`, and `dcStatus`. *(RM currently omits `dcItemId`/`dcLineClosed` — tracked after S1.)*
- `PASS`: closes `quantity` (`passedQty = quantity`, `rejectedQty = 0`). Moves the line out of Quality Check; RM updates `dcStatus` as today when all lines on the DC are accounted.
- `REWORK`: moves `quantity` to `qcRejectedQty`, creates a `dc_rework_items` entry (`PENDING_ACK`) in RM's Rework tab with hidden `reworkRef` (and optional `parentReworkRef`) and optional `rmVendorId` preselected (RM may change it; `vendorChanged` reports the change to Production). Same vendor keeps the DC number; new vendor gets a new DC number.
- `CLOSE_NO_REWORK`: moves `quantity` to `qcRejectedQty`, records a terminal `dc_rework_items` entry with status `CLOSED_NO_REWORK` (no rework DC created).
- In a set (`HM`/`LM`), target only the failed gauge's `dcItemId`.
- All rework DCs of `PRODUCTION`-QC items (including new-vendor rework DCs) block manual RM QC (`409`).
- On `409 CONFLICT`, Production stops retrying and surfaces the conflict to Admin.

### Verdict Response (`200 OK`)

```json
{
  "verdictId": "uuid",
  "requestId": "uuid",
  "dcItemId": "uuid",
  "action": "PASS",
  "qcPendingQty": 0,
  "qcPassedQty": 40,
  "qcRejectedQty": 0,
  "dcStatus": "CLOSED",
  "dcLineClosed": false
}
```

### Verdict Notable Errors

- `409 DC_ITEM_ID_REQUIRED` — request has multiple linked DC lines and `dcItemId` was omitted.
- `409 DC_ITEM_NOT_FOUND` — `dcItemId` is not linked to `requestId`.
- `409 RM_MODE_REJECTS_VERDICT` — request has `qcMode = "RM"`.
- `409 INSUFFICIENT_QC_PENDING` — `passedQty + rejectedQty > qcPendingQty` on that line.
- `409 VERDICT_PAYLOAD_MISMATCH` — duplicate `verdictId` with **any** differing field (`requestId`, `dcItemId`, `action`, `quantity` / `passedQty` / `rejectedQty`, `rmVendorId`, `remarks`, `qcMode`, `isFinal`, `reworkRef`, `parentReworkRef`). Identical replay returns `200 OK`.

---

## 3. `POST /api/integration/vendor-dc-requests/:requestId/link-dc-item`

Links an existing **unlinked** Type 1 (`PRODUCTION_PROCESS_OUTWARD`) DC line to a Production request.  
Guard: `x-integration-key` + `INTEGRATION_VENDOR_REQUEST_ENABLED=true`.

### Link Request Body

```json
{
  "dcItemId": "uuid"
}
```

### Rules

- **Permissions:** `"Use this DC"` is available to PM and Admin. All other manual linking (`link-dc-item`) is **Admin only**; no manual link popup for other users.
- Request must exist and must not be `CANCELLED`.
- `dcItemId` must exist, belong to a Type 1 DC, and have `request_id IS NULL`.
- If request has `rmScId`, DC line `scId` must match.
- HM/LM grade tags must match **exactly** (`HM === HM`, `LM === LM`, untagged === untagged).
- DC line quantity must not exceed `pendingQty`. Different vendors **are allowed** and reported via `dcLines[]`.
- Sets `status = "DC_RAISED"` and preserves first linked DC in legacy scalar fields (`dcId`, `dcItemId`, `dcNumber`, `dcRaisedAt`).

### Link Response (`200 OK`)

Returns the full `GET /api/integration/vendor-dc-requests/:requestId` payload (including updated `pendingQty` and `dcLines[]`).

### Link Notable Errors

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
  "setHalf": "HM | LM | null",
  "qtySent": 60,
  "qtyReceived": 40,
  "actualReceivedQty": 60,
  "qcPassedQty": 40,
  "qcRejectedQty": 0
}
```

`GET /api/integration/sc` item quantities preserve **exact decimals** (never floored). Set items include `isSet` and total quantity; HM/LM allocation follows Set Splitting below.

---

## Auto-Link, Set Splitting & DC Print Rules

Active only when `INTEGRATION_VENDOR_REQUEST_ENABLED=true` and `VENDOR_DC_V2_ENABLED=true`.

- **Direct link (ticked requests):** Requests ticked directly from **Vendor DC Info** link directly to their selected DC lines (no operation prompt).
- **Auto-link match (manual Type 1 DC creation):** Matches pending / partially-raised requests (`pendingQty > 0`) on `SC` + **exact product (`HM`/`LM` exact match)** + **operation**, oldest first, any vendor (actual vendor reported per line in `dcLines[]`).
  - **1 match:** auto-linked. `qty < pendingQty` part-links and leaves the remainder pending.
  - **Excess quantity (`qty > pendingQty`):** link up to `pendingQty`; the excess stays as a **separate unlinked line** on the same DC.
  - **Multiple pending requests differing by operation:** RM rejects with `409 OPERATION_SELECTION_REQUIRED` and `candidates[]` so the user picks the operation.
  - **0 matches:** plain manual DC line (unchanged).
- **Set items (`isSet = true`):** Entered as one total line; RM splits `HM`/`LM` equally. For **every odd set quantity (`1`, `3`, `5`, ...)**, RM asks `HM` or `LM` for the extra piece via `hmQty` / `lmQty`. DC lines of sets carry `setHalf: "HM" | "LM"` (or `null` for non-set items). Fractions are never floored.
- **DC Print (original and rework):** One line per product with quantity, no piece numbers, no `HM`/`LM` grade tags, and no hidden `reworkRef`.
- **Admin Closure (Production-linked DC lines only):** Only inwarded pieces (`actualReceivedQty`) pass (`adminClosedQty`); a Production fail still waits for PM; the DC stays open so remaining pieces can be inwarded. Type 2, Type 3, and unlinked lines remain unchanged.

---

## Missing Field Fallbacks (Production)

| Missing field | Production behavior |
| --- | --- |
| `qcMode` (response) | Uses saved `vendor_marks.verification_mode` (`SINGLE` / `DUAL` / `RM` / `PRODUCTION` / `BOTH`). |
| `rmVerdictRecord` (legacy `BOTH`) | Shows **no RM record**. Does **not** fall back to `qcPassedQty` / `qcRejectedQty`. |
| `reworkCycles` | Leaves existing rework cycles unchanged; polling continues as today. |
| `reworkCycles[i].reworkRef` | Skips that entry with a warning log; does not fail the poll. |
| `dcLineClosed` | Computes closure from `actualReceivedQty >= line quantity`, `qcPendingQty === 0`, and rework cycle settlement rules above. |
| Return / QC qty fields | Same as today (no pieces moved). |
