# Vendor DC Integration Audit — RM App (`rm-workflow-system`)

**Mode:** Read-only audit (no code, schema, data, config, commit, push, or DB writes performed).  
**Branch / HEAD:** `main` at `5161591` (clean working tree; no tests or Neon runs executed).  
**Date:** 2026-12-29  

> **Target Requirement (defined by Po):**
>
> - Existing RM screens, manual DC flow, numbering, inward lock, and RM QC must work **exact as today**.
> - A **Production switch** is saved on each request:
>   - **OFF:** RM QC as originally.
>   - **ON:** QC values are entered in Production, so RM users must **not** QC these DCs. RM shows `QC pending` until Production sends one of:
>     1. **pass** (close),
>     2. **rework** (same vendor keeps DC number; new vendor gets a new one), or
>     3. **close failed qty without rework DC**.

---

## 1. Integration Commits & Changed Files

Started from `5fee2f1`, `4094a7f`, `9154fe7`, `4fe2cab`, `19b003c`; `git log` identified **6 additional** integration commits (`cca807e`, `afe2d58`, `ccae208`, `63822e2`, `adaf0c3`, `5161591`) — **11 commits total**. (Unrelated `eb5d7e6` touched `run-migrations.ts` for `is_set`, not vendor DC.)

| Commit | Date | Summary | Files |
| --- | --- | --- | --- |
| `cca807e` | 2026-12-23 | Read-only integration SC endpoint | `backend/src/app.module.ts`, `backend/src/integration/integration.module.ts`, `backend/src/integration/guards/integration-api-key.guard.ts`, `backend/src/integration/controllers/integration-sc.controller.ts`, `backend/src/integration/services/integration-sc.service.ts` |
| `afe2d58` | 2026-12-23 | Add `api/` prefix to SC route | `backend/src/integration/controllers/integration-sc.controller.ts` |
| `5fee2f1` | 2026-12-26 | Read-only vendors & Type-1 DCs endpoints | `backend/src/integration/controllers/integration-vendor.controller.ts`, `backend/src/integration/controllers/integration-dc.controller.ts`, `backend/src/integration/guards/integration-vendor-dc-enabled.guard.ts`, `backend/src/integration/integration.module.ts`, `backend/src/integration/services/integration-vendor.service.ts`, `backend/src/integration/services/integration-dc.service.ts` |
| `4094a7f` | 2026-12-26 | Verification tests for vendors & DCs | `backend/src/integration/integration-vendor-dc.spec.ts` (527 lines) |
| `9154fe7` | 2026-12-26 | D2 vendor DC request integration + UI | `backend/src/config/data-source.ts`, `backend/src/database/migrations/1795300000000-AddVendorDcRequests.ts`, `backend/src/database/run-migrations.ts`, `backend/src/delivery-challan/delivery-challan.module.ts`, `backend/src/delivery-challan/delivery-challan.service.ts`, `backend/src/delivery-challan/dto/delivery-challan-item.dto.ts`, `backend/src/delivery-challan/entities/delivery-challan-item.entity.ts`, `backend/src/delivery-challan/entities/vendor-dc-request.entity.ts`, `backend/src/delivery-challan/vendor-dc-request-ui.controller.ts`, `backend/src/integration/controllers/integration-vendor-request.controller.ts`, `backend/src/integration/guards/integration-vendor-request-enabled.guard.ts`, `backend/src/integration/integration.module.ts`, `backend/src/integration/services/integration-vendor-request.service.ts`, `backend/src/vendor/vendor.service.ts`, `frontend/src/components/layout/Sidebar.tsx`, `frontend/src/pages/VendorDcInfoWorkspace.tsx`, `frontend/src/routeConfig.tsx` |
| `4fe2cab` | 2026-12-26 | D3 QC verdict endpoint, qty fields, linked-DC guards | `backend/src/config/data-source.ts`, `backend/src/database/migrations/1795400000000-AddVendorDcQcVerdicts.ts`, `backend/src/database/run-migrations.ts`, `backend/src/delivery-challan/delivery-challan.module.ts`, `backend/src/delivery-challan/delivery-challan.service.ts`, `backend/src/delivery-challan/entities/vendor-dc-qc-verdict.entity.ts`, `backend/src/integration/controllers/integration-vendor-request.controller.ts`, `backend/src/integration/guards/integration-qc-verdict-enabled.guard.ts`, `backend/src/integration/integration.module.ts`, `backend/src/integration/services/integration-vendor-request.service.ts` |
| `ccae208` | 2026-12-28 | V1–V4 `qcMode`, `rmVerdictRecord`, `reworkRef`, rework fixes | `backend/src/database/migrations/1795500000000-AddVendorDcV2Columns.ts`, `backend/src/database/run-migrations.ts`, `backend/src/delivery-challan/delivery-challan.service.ts`, `backend/src/delivery-challan/dto/delivery-challan-item.dto.ts`, `backend/src/delivery-challan/entities/dc-rework-item.entity.ts`, `backend/src/delivery-challan/entities/vendor-dc-qc-verdict.entity.ts`, `backend/src/delivery-challan/entities/vendor-dc-request.entity.ts`, `backend/src/delivery-challan/vendor-dc-request-ui.controller.ts`, `backend/src/integration/guards/integration-qc-verdict-enabled.guard.ts`, `backend/src/integration/services/integration-vendor-request.service.ts`, `frontend/src/components/dispatch/QcInspectionModal.tsx`, `frontend/src/components/dispatch/Type1DispatchWizard.tsx`, `frontend/src/pages/VendorDcInfoWorkspace.tsx`, `frontend/src/types/delivery-challan.dto.ts` |
| `63822e2` | 2026-12-28 | DC close rule, V2 labels, env docs, V1–V4 tests | `.env.example`, `backend/.env.example`, `backend/src/delivery-challan/delivery-challan-v2-modes.spec.ts` (480 lines), `backend/src/delivery-challan/delivery-challan.service.ts`, `backend/src/integration/integration-vendor-request-v2.spec.ts` (627 lines), `backend/src/integration/services/integration-vendor-request.service.ts`, `frontend/src/components/dispatch/ActiveCustodyBoard.tsx`, `frontend/src/components/dispatch/QcInspectionModal.tsx`, `frontend/src/components/dispatch/ReconciliationGrid.tsx`, `frontend/src/components/dispatch/Type1DispatchWizard.tsx`, `frontend/src/tests/vendor_dc_qc_mode.test.ts` (68 lines), `frontend/src/utils/vendorDcQcMode.ts` |
| `adaf0c3` | 2026-12-28 | `dcLineClosed`, `qcMode` fallback, repeat `reworkRef`, labels | `backend/src/delivery-challan/delivery-challan-v2-modes.spec.ts`, `backend/src/delivery-challan/delivery-challan.service.ts`, `backend/src/integration/integration-vendor-request-v2.spec.ts`, `backend/src/integration/services/integration-vendor-request.service.ts`, `frontend/src/components/dispatch/ActiveCustodyBoard.tsx`, `frontend/src/components/dispatch/QcInspectionModal.tsx`, `frontend/src/components/dispatch/ReconciliationGrid.tsx`, `frontend/src/components/dispatch/Type1DispatchWizard.tsx`, `frontend/src/pages/VendorDcInfoWorkspace.tsx`, `frontend/src/tests/vendor_dc_qc_mode.test.ts`, `frontend/src/utils/vendorDcQcMode.ts` |
| `19b003c` | 2026-12-28 | Link existing DC, Type 1 link suggestions, HM/LM guard, rework cycle counters | `backend/src/database/migrations/1795600000000-AddReworkCycleCounters.ts`, `backend/src/database/run-migrations.ts`, `backend/src/delivery-challan/delivery-challan.service.ts`, `backend/src/delivery-challan/entities/dc-rework-item.entity.ts`, `backend/src/delivery-challan/vendor-dc-request-ui.controller.ts`, `backend/src/integration/services/integration-vendor-request.service.ts`, `frontend/src/components/dispatch/Type1DispatchWizard.tsx`, `frontend/src/pages/VendorDcInfoWorkspace.tsx` |
| `5161591` | 2026-12-28 | Confirmation checkbox on product name mismatch when linking existing DC | `backend/src/delivery-challan/vendor-dc-request-ui.controller.ts`, `frontend/src/pages/VendorDcInfoWorkspace.tsx` |

---

## 2. Classification: KEEP / CHANGE / REMOVE

### 2.1 Integration Endpoints (API Key Guarded)

| Endpoint | File:Line | Decision | Reason |
| --- | --- | --- | --- |
| `GET /api/integration/sc` | `backend/src/integration/controllers/integration-sc.controller.ts:8-16` | **KEEP** | Read-only SC snapshot; separate from vendor DC QC logic. |
| `GET /api/integration/vendors` | `backend/src/integration/controllers/integration-vendor.controller.ts:9-19` | **KEEP** | Read-only vendor snapshot behind `INTEGRATION_VENDOR_DC_ENABLED`. |
| `GET /api/integration/dcs` | `backend/src/integration/controllers/integration-dc.controller.ts:9-17` | **KEEP** | Read-only Type-1 DC snapshot behind `INTEGRATION_VENDOR_DC_ENABLED`. |
| `POST /api/integration/vendor-dc-requests` | `backend/src/integration/controllers/integration-vendor-request.controller.ts:28-35`, `integration-vendor-request.service.ts:192-298` | **CHANGE** | Currently takes `verificationMode` (`SINGLE`/`DUAL`) + optional `qcMode` (`RM`/`BOTH`/`PRODUCTION`). Must store and enforce Po's binary **Production switch** (`OFF`/`ON`); remove `BOTH` behavior for new requests. |
| `GET /api/integration/vendor-dc-requests/:requestId` | `backend/src/integration/controllers/integration-vendor-request.controller.ts:37-42`, `integration-vendor-request.service.ts:300-309, 667-818` | **CHANGE** | Returns `dcLineClosed`, `rmVerdictRecord`, `reworkCycles`. Must return the saved Production switch state, accurate rework/closure status (including closed-without-rework qty), and not treat `RE_DISPATCHED` as closed if rework hasn't returned/passed. |
| `POST /api/integration/vendor-dc-requests/:requestId/cancel` | `backend/src/integration/controllers/integration-vendor-request.controller.ts:44-50`, `integration-vendor-request.service.ts:311-355` | **KEEP** | Clean idempotent cancel for `PENDING` requests; rejects `DC_RAISED`. |
| `POST /api/integration/vendor-dc-requests/:requestId/qc-verdict` | `backend/src/integration/controllers/integration-vendor-request.controller.ts:52-61`, `integration-vendor-request.service.ts:357-572` | **CHANGE** | Currently only accepts `{ passedQty, rejectedQty, remarks, qcMode, isFinal, reworkRef, parentReworkRef }` and always pushes `rejectedQty > 0` to `dc_rework_items` with status `PENDING_ACK`. Must support Production's 3 explicit outcomes: **pass (close)**, **rework (same vendor / new vendor)**, and **close failed qty without rework DC**. Guard must key off the saved Production switch (`ON` accepts verdict; `OFF` rejects). |

### 2.2 Internal UI Endpoints (`JwtAuthGuard`, `RolesGuard`)

| Endpoint | File:Line | Decision | Reason |
| --- | --- | --- | --- |
| `GET /api/vendor-dc-requests/status` | `backend/src/delivery-challan/vendor-dc-request-ui.controller.ts:67-73` | **CHANGE** | Currently returns `{ enabled, vendorDcV2Enabled }`. Simplify once flag structure is aligned with Po's decision. |
| `GET /api/vendor-dc-requests` | `backend/src/delivery-challan/vendor-dc-request-ui.controller.ts:75-138` | **CHANGE** | Expose binary Production switch status clearly (keep `qcMode` nullable for legacy rows). |
| `GET /api/vendor-dc-requests/scs` | `backend/src/delivery-challan/vendor-dc-request-ui.controller.ts:140-162` | **KEEP** | Read-only SC picker for requests missing `rmScId`. |
| `GET /api/vendor-dc-requests/:requestId/link-candidates` | `backend/src/delivery-challan/vendor-dc-request-ui.controller.ts:164-245` | **KEEP** | Read-only suggestion list for linking existing Type-1 DCs (vendor, qty, HM/LM checks). |
| `POST /api/vendor-dc-requests/:requestId/link-dc-item` | `backend/src/delivery-challan/vendor-dc-request-ui.controller.ts:247-399` | **KEEP** | Links existing unlinked Type-1 DC item with vendor/qty/SC/HM-LM/mismatch-confirm guards. |
| `POST /api/delivery-challans/type-1` | `backend/src/delivery-challan/delivery-challan.service.ts:140-690` | **CHANGE (minor)** | Existing manual flow (`!item.requestId`) is preserved. Linked request block (`lines 174-275`, `370-520`) should keep working; note `useScAssembly` and `RM_ITEM_REQUIRED` only run when `VENDOR_DC_V2_ENABLED=true`. |
| `POST /api/delivery-challans/:id/qc-inspect` | `backend/src/delivery-challan/delivery-challan.service.ts:2857-3277` | **CHANGE** | Replace 3-way `RM`/`BOTH`/`PRODUCTION` + `verificationMode` fallback branching (`lines 2955-2984, 3030-3036`) with a single check: if linked line has Production switch **ON**, reject manual RM QC (`409`); if **OFF**, run normal RM QC. Remove `BOTH` record-only intercept for new ON/OFF requests. |
| `PATCH /api/delivery-challans/:id/close` | `backend/src/delivery-challan/delivery-challan.controller.ts:259-265`, `delivery-challan.service.ts:3568-3590` | **CHANGE** | Add guard to block manual Administrative Closure on Production-switch-**ON** DCs while `qcPendingQty > 0` (pending Po confirmation; see Section 8). |
| `DELETE /api/delivery-challans/:id` & `/:id/items/:itemId` | `backend/src/delivery-challan/delivery-challan.service.ts:4529-4646, 4714-4807` | **KEEP** | Safely blocks deleting linked DCs/lines with return or verdict qty, and resets request to `PENDING` when unlinking a zero-return DC. |
| `POST /api/delivery-challans/rework/:id/re-dispatch` | `backend/src/delivery-challan/delivery-challan.service.ts:3319-3566` | **CHANGE** | Currently does **not** copy `requestId` onto new-vendor rework DC items (`lines 3510-3524`), leaving a bypass where RM could QC a new-vendor rework DC of an `ON` request. (Pending Po confirmation on inheritance.) |

### 2.3 Screens & UI Components

| Screen / Component | File:Line | Decision | Reason |
| --- | --- | --- | --- |
| `VendorDcInfoWorkspace` (`/dispatch/vendor-dc-info`) | `frontend/src/pages/VendorDcInfoWorkspace.tsx:1-846`, `routeConfig.tsx:55-57, 201`, `Sidebar.tsx:184-205, 253, 344-348` | **CHANGE** | Keep screen, raise modal, and link-existing-DC modal. Update `Verification` badge (`lines 422-437, 529-536`) to show Production switch `ON`/`OFF` instead of `BOTH`/`SINGLE`/`DUAL`. |
| `Type1DispatchWizard` | `frontend/src/components/dispatch/Type1DispatchWizard.tsx:207-780` | **CHANGE** | **Impacts manual DC flow** — see Section 3. Needs Po confirmation whether to keep `manualDupWarning` suggestion modal on manual submit, and simplify `qcMode` labels. |
| `ActiveCustodyBoard` | `frontend/src/components/dispatch/ActiveCustodyBoard.tsx:676-685, 759-807` | **CHANGE** | Keep `Do QC in Production` lock pill/state for `ON` lines; **remove** `BOTH (RM record-only)` badge (`lines 681-685`). Ensure mixed DCs clearly show `QC pending (Production)` per line. |
| `ReconciliationGrid` | `frontend/src/components/dispatch/ReconciliationGrid.tsx:161-170` | **CHANGE** | Keep `Do QC in Production` badge; **remove** `BOTH (RM record-only)` badge (`lines 166-170`). |
| `QcInspectionModal` | `frontend/src/components/dispatch/QcInspectionModal.tsx:96-135, 315-360, 550-564` | **CHANGE** | Keep hiding QC inputs for `ON` lines; **remove** `bothRecordOnly` / `Save RM QC Record` path (`lines 99-100, 130-133, 323-327, 560-563`). |
| `vendorDcQcMode.ts` | `frontend/src/utils/vendorDcQcMode.ts:1-28` | **CHANGE** | Remove `isBothQcMode` / `BOTH` label; map Production-switch `ON` cleanly. |
| `ChallanClosureModal` / `DockReceiptWorkspace` | `frontend/src/components/dispatch/ChallanClosureModal.tsx:1-127`, `frontend/src/pages/DockReceiptWorkspace.tsx:615-792` | **KEEP** (no change made by integration commits) | Existing Administrative Closure UI. Does **not** handle rework closure or `closureNotes` persistence (see Section 4). |

### 2.4 Migrations

| Migration | File | Registered in `run-migrations.ts` | Decision | Reason |
| --- | --- | --- | --- | --- |
| `AddVendorDcRequests1795300000000` | `backend/src/database/migrations/1795300000000-AddVendorDcRequests.ts:1-65` | YES (`run-migrations.ts:19, 107-110`) | **KEEP** | Creates `vendor_dc_requests` table + nullable `delivery_challan_items.request_id` + unique partial index. Safe & additive. |
| `AddVendorDcQcVerdicts1795400000000` | `backend/src/database/migrations/1795400000000-AddVendorDcQcVerdicts.ts:1-42` | YES (`run-migrations.ts:20, 112-115`) | **KEEP** | Creates `vendor_dc_qc_verdicts` audit/idempotency table. Safe & additive. |
| `AddVendorDcV2Columns1795500000000` | `backend/src/database/migrations/1795500000000-AddVendorDcV2Columns.ts:1-89` | YES (`run-migrations.ts:21, 117-120`) | **KEEP (schema)** | Adds nullable `qc_mode`, `rm_verdict_*` on `vendor_dc_requests`; `source_dc_item_id`, `request_id`, `rework_ref`, `parent_rework_ref` on `dc_rework_items`; `qc_mode`, `is_final`, `rework_ref`, `parent_rework_ref` on `vendor_dc_qc_verdicts`. **Do NOT drop columns** (zero data loss); simply stop writing `rm_verdict_*` / `BOTH`. |
| `AddReworkCycleCounters1795600000000` | `backend/src/database/migrations/1795600000000-AddReworkCycleCounters.ts:1-25` | YES (`run-migrations.ts:22, 122-125`) | **KEEP** | Adds `cycle_returned_qty`, `cycle_qc_pending_qty`, `cycle_qc_passed_qty`, `cycle_qc_rejected_qty` (default `0`) on `dc_rework_items`. Needed to track same-vendor rework cycle progress accurately. |
| *(New additive migration needed)* | — | — | **CHANGE (add)** | Needed **only if** Po adds a terminal status for "close failed qty without rework DC" or an explicit `production_qc_enabled` boolean column (or if reusing `qc_mode = 'PRODUCTION'`/`'RM'`, no new column is needed for the switch itself!). |

### 2.5 Environment Flags

| Env Flag | Referenced At | Decision | Reason |
| --- | --- | --- | --- |
| `INTEGRATION_API_KEY` | `integration-api-key.guard.ts:13` | **KEEP** | Shared key authenticating all `/api/integration/*` calls. |
| `INTEGRATION_SC_FROM_DATE` | `integration-sc.service.ts:70` | **KEEP** | Cutoff date for `GET /api/integration/sc`. |
| `INTEGRATION_VENDOR_DC_ENABLED` | `integration-vendor-dc-enabled.guard.ts:10`, `.env.example:46`, `backend/.env.example:87` | **KEEP** | Gates read-only `GET /api/integration/vendors` and `/dcs`. |
| `INTEGRATION_VENDOR_REQUEST_ENABLED` | `integration-vendor-request-enabled.guard.ts:10`, `vendor-dc-request-ui.controller.ts:70, 403`, `delivery-challan.service.ts:178`, `.env.example:47`, `backend/.env.example:88` | **KEEP** | Master kill-switch for vendor DC request endpoints & UI. |
| `INTEGRATION_QC_VERDICT_ENABLED` | `integration-qc-verdict-enabled.guard.ts:12`, `integration-vendor-request.service.ts:432`, `delivery-challan.service.ts:2937, 2968, 2977, 3375, 4529, 4714`, `.env.example:48`, `backend/.env.example:89` | **REMOVE (consolidate)** | Currently overlaps awkwardly with `VENDOR_DC_V2_ENABLED` (e.g., `integration-qc-verdict-enabled.guard.ts:10-12` passes if *either* flag is `true`). Consolidate into a single flag once legacy `SINGLE`/`DUAL` rows are retired. |
| `VENDOR_DC_V2_ENABLED` | `delivery-challan.service.ts:104`, `integration-vendor-request.service.ts:206, 419, 718`, `integration-qc-verdict-enabled.guard.ts:11`, `vendor-dc-request-ui.controller.ts:71, 120`, `.env.example:49`, `backend/.env.example:90` | **CHANGE** | Currently gates both V2 `qcMode` (incl. `BOTH`), `RM_ITEM_REQUIRED`, `reworkCycles`, `findAll` `qcMode` enrichment, and manual-line link suggestions (`Type1DispatchWizard.tsx:245-246`). Keep as rollout gate during transition, or unify with `INTEGRATION_QC_VERDICT_ENABLED` after cutover. |

---

## 3. Every Change These Commits Made to Existing RM Behaviour

1. **Startup auto-migrations (`run-migrations.ts:19-22, 107-125`):**  
   All 4 vendor DC migrations run **automatically on every server boot**, even when all env flags are `false`.
2. **Type-1 DC creation (`delivery-challan.service.ts:171-689`):**  
   - Manual lines (`!item.requestId`) follow the existing resolution path, **no numbering or inward-lock change**.
   - Linked lines (`item.requestId` present) enforce `INTEGRATION_VENDOR_REQUEST_ENABLED`, locked vendor/SC/full-qty, HM↔LM mutual exclusion (`lines 245-272`), and (when V2 flag is on) strict `RM_ITEM_REQUIRED` matching against `RmItem` / `useScAssembly` (`lines 404-514`). Also updates `vendor_dc_requests` to `DC_RAISED`.
3. **Type-1 DC creation UI (`Type1DispatchWizard.tsx:245-246, 615-715`):**  
   - **Direct change to existing manual DC submit path:** When `INTEGRATION_VENDOR_REQUEST_ENABLED=true` **and** `VENDOR_DC_V2_ENABLED=true`, submitting a *manual* DC that fuzzy-matches a `PENDING` Production request for the same SC (even with different vendor/qty) **intercepts submission** and opens `manualDupWarning` link-suggestion modal (`lines 705-709`). When either flag is `false`, manual flow is unchanged.
   - `handleFormSubmit` (`lines 715-732`) preserves `handleSubmit(onSubmit)(e)` when `selectedCount === 0`.
4. **DC list query (`delivery-challan.service.ts:2091, 2138-2166`):**  
   - Always selects `item.requestId` (additive).
   - When `VENDOR_DC_V2_ENABLED=true`, runs an extra query against `vendor_dc_requests` and attaches `item.qcMode` and `item.verificationMode` on returned items. (`findOne` at `line 2183` and `getPrintableChallanData` at `line 2199` were **not** changed.)
5. **DC return inward (`delivery-challan.service.ts:2780-2796`):**  
   - When `VENDOR_DC_V2_ENABLED=true` and `activeReworks.length > 0`, allocates incoming `qtyReceived` into `dc_rework_items.cycle_returned_qty` / `cycle_qc_pending_qty`. Does **not** alter `vendorPending` or `actualReceivedQty` validation.
6. **DC printable lookup (`delivery-challan.service.ts:2379-2382`):**  
   - When `VENDOR_DC_V2_ENABLED=true` and `rw.sourceDcItemId` is set, matches rework line by exact `sourceDcItemId` instead of fuzzy product/part matching.
7. **QC inspection (`delivery-challan.service.ts:2857-3277`):**  
   - Refactored `qcInspectChallan` into `qcInspectChallanInTransaction` (reused by integration endpoint).
   - Manual QC (`source !== 'integration'`) is **blocked (`409`)** for:
     - `qcMode === 'PRODUCTION'` when `VENDOR_DC_V2_ENABLED=true` (`lines 2958-2963`),
     - legacy `qcMode == null && verificationMode === 'SINGLE'` when `INTEGRATION_QC_VERDICT_ENABLED=true` (`lines 2966-2984`).
   - For `qcMode === 'BOTH'` when `VENDOR_DC_V2_ENABLED=true`, manual QC **does not error** — it silently saves `rm_verdict_*` on `vendor_dc_requests` and skips updating `delivery_challan_items`, `dc_movements`, `dc_rework_items`, `dc_qc_inspections`, and DC status (`lines 3030-3036, 3246-3249`).
   - On `rejectedQty > 0` when `VENDOR_DC_V2_ENABLED=true`, populates `sourceDcItemId`, `requestId`, `reworkRef`, `parentReworkRef` on `dc_rework_items` (`lines 3131-3166`), and updates same-vendor `cycle_qc_*` counters (`lines 3201-3231`).
   - Note: line 3150-3153 also generates `reworkRef` for `RM` mode / legacy `SINGLE` / integration verdicts / repeat reworks.
8. **Rework re-dispatch (`delivery-challan.service.ts:3374-3466`):**  
   - When either `VENDOR_DC_V2_ENABLED=true` or `INTEGRATION_QC_VERDICT_ENABLED=true`, same-vendor rework acquires a `pessimistic_write` lock on the source DC and blocks re-dispatch with `409 QC_PENDING_EXISTS` if any linked line still has `qcPendingQty > 0` (`lines 3386-3402`).
   - When `VENDOR_DC_V2_ENABLED=true` and `sourceDcItemId` is set, matches exact line ID instead of fuzzy matching (`lines 3425-3426`) and records `challanItemId: matchedItemId` on the new `DcMovement` (`line 3466`).
9. **DC delete & DC item delete (`delivery-challan.service.ts:4529-4646, 4714-4807`):**  
   - When either `VENDOR_DC_V2_ENABLED=true` or `INTEGRATION_QC_VERDICT_ENABLED=true`, blocks deleting a linked DC/item if it has any returned qty or any `vendor_dc_qc_verdicts` row (`409 LINKED_DC_HAS_RETURN_OR_VERDICT`). Also adds an explicit `CLOSED` check inside the linked guard.
   - **Unconditionally** (even with all flags `false`) executes `vdrRepo.update(..., { status: PENDING, dcId: null, ... })` on `vendor_dc_requests` when deleting a DC or DC item (`lines 4622-4645, 4785-4807`). Safe only because `1795300000000` is auto-run on boot.
   - Re-throws `HttpException` in `catch` blocks (`lines 4659-4661, 4823-4825`) instead of wrapping in `BadRequestException`.
10. **Vendor delete (`backend/src/vendor/vendor.service.ts:208-218`):**  
    - **Unconditionally** checks `SELECT COUNT(*) FROM vendor_dc_requests WHERE vendor_id = $1` and blocks vendor deletion if `> 0`.
11. **Sidebar & Routing (`Sidebar.tsx:184-205, 253, 344-348`, `routeConfig.tsx:55-57, 201`):**  
    - Adds `Vendor DC Info` nav item for `STORES`/`ADMIN` only when `GET /api/vendor-dc-requests/status` returns `enabled: true`. No impact when flag is `false`. (Note: fires one `/api/vendor-dc-requests/status` query per `STORES`/`ADMIN` session with `staleTime: 60000`.)
12. **ActiveCustodyBoard / ReconciliationGrid / QcInspectionModal:**  
    - When `item.qcMode` is absent (flags `false` or manual DC), UI behaves **identically to before** (`getDcQcActionState` returns `INSPECT_QC` when `qcPendingQty > 0`).
    - When `item.qcMode === 'PRODUCTION'`, hides `Inspect QC` button (only if **all** pending lines are `PRODUCTION`) and disables QC inputs for that line in the modal.
    - When `item.qcMode === 'BOTH'`, shows amber `Do QC in Production (RM record-only)` badge and changes submit button to `Save RM QC Record`.
13. **DTO / Entities:**  
    - `DeliveryChallanItemDto` adds optional `requestId` and `useScAssembly` (`delivery-challan-item.dto.ts:72-78`).
    - `DeliveryChallanItem` entity adds nullable `requestId` (`delivery-challan-item.entity.ts:138-139`).
    - `DcReworkItem` entity adds nullable `sourceDcItemId`, `requestId`, `reworkRef`, `parentReworkRef`, plus `cycle_*` numeric defaults (`dc-rework-item.entity.ts:46-57, 130-141`).
    - `frontend/src/types/delivery-challan.dto.ts` adds optional `sourceDcItemId`, `requestId`, `qcMode`, `verificationMode`.

---

## 4. How Rework Closure Works Today (Including Administrative Closure)

### 4.1 Current Rework Lifecycle

1. **Rejection creates rework item:** In `qcInspectChallanInTransaction` (`delivery-challan.service.ts:3124-3184`), any `rejectedQty > 0` inserts a `dc_rework_items` row with `rework_status = 'PENDING_ACK'`.
2. **Parent DC auto-closes immediately:** Immediately after (`lines 3251-3266`), `allFullyAccounted` evaluates `(qcPassedQty + qcRejectedQty) >= target && qcPendingQty <= 0`. **Even with an open `PENDING_ACK` rework item, RM's parent DC status flips to `CLOSED` right away.**
3. **Only 2 forward transitions exist (`ReworkItemStatus` at `dc-rework-item.entity.ts:18-22`):**
   - `PENDING_ACK` → `MARKED_OKAY` via `markReworkItemOkay()` (`delivery-challan.service.ts:3303-3313`).
   - `MARKED_OKAY` → `RE_DISPATCHED` via `reDispatchReworkItem()` (`delivery-challan.service.ts:3319-3566`):
     - **Same vendor** (`lines 3372-3476`): reuses `sourceDcId` (**keeps same DC number**), resets `status = DISPATCHED`, `actualReturnDate = null`, sets `it.qcPendingQty = 0`, adds a `DcMovement`. On subsequent return (`processChallanReturn`, `lines 2714-2726`), `reworkQtyAtVendor` is subtracted from `qcRejectedQty` so `vendorPending` opens back up for the rework qty.
     - **Different vendor** (`lines 3495-3542`): calls `generateNextChallanNumber` (**new DC number**), creates a new `DeliveryChallan` + `DeliveryChallanItem` (`requestId` is **NOT** copied), and sets `reworkDcId` / `reworkDcNumber`.
4. **No "close without rework DC" capability exists:** `ReworkItemStatus` has only `PENDING_ACK`, `MARKED_OKAY`, `RE_DISPATCHED`. There is **no** status or endpoint to close/scrap/write-off failed qty without raising a rework DC.
5. **`dcLineClosed` bug/mismatch (`integration-vendor-request.service.ts:798-808`):**  
   `dcLineClosed` becomes `true` as soon as `allAccounted && reworkItems.every(rw => rw.reworkStatus === 'RE_DISPATCHED' && rw.reworkDcNumber)`. It does **not** wait for the rework DC to return or pass QC!

### 4.2 Does Administrative Closure Work on Rework Qty?

**NO.** `PATCH /api/delivery-challans/:id/close` (`delivery-challan.controller.ts:259-265` → `closeChallan` at `delivery-challan.service.ts:3568-3590`):

- Only sets `delivery_challans.status = 'CLOSED'` (`line 3585`).
- Does **NOT** accept or save `closureNotes` from `ChallanClosureModal` (`controller:259-264` has no `@Body()`).
- Does **NOT** touch `dc_rework_items` (leaves `PENDING_ACK`, `MARKED_OKAY`, and `RE_DISPATCHED` rows open forever).
- Does **NOT** touch `delivery_challan_items` (`qcPendingQty`, `qcPassedQty`, `qcRejectedQty`, `quantityReturned`).
- Does **NOT** update `vendor_dc_requests` or emit a closure verdict to Production.
- Rejects calling `closeChallan` if `challan.status === 'CLOSED'` (`line 3577`) — which is already the status of any parent DC whose `rejectedQty > 0` created a `PENDING_ACK` rework item!
- On a **re-opened same-vendor rework DC** (`status = DISPATCHED`), calling Administrative Closure only flips the DC header back to `CLOSED` while leaving the `dc_rework_items` row in `RE_DISPATCHED` and `cycle_*` counters unchanged.

---

## 5. Can RM Currently Block RM QC on an ON Request?

**Partially YES — only when feature flags are enabled, and with 4 gaps:**

| Layer | Current Check | File:Line | Result |
| --- | --- | --- | --- |
| Backend manual QC | `VENDOR_DC_V2_ENABLED=true && qcMode === 'PRODUCTION'` → `409 PRODUCTION_MODE_QC_MANAGED_BY_PRODUCTION` | `delivery-challan.service.ts:2958-2963` | Blocks direct API & UI calls. |
| Backend legacy fallback | `INTEGRATION_QC_VERDICT_ENABLED=true && qcMode == null && verificationMode === 'SINGLE'` → `409 SINGLE_MODE_QC_MANAGED_BY_PRODUCTION` | `delivery-challan.service.ts:2966-2984` | Blocks legacy `SINGLE` only. |
| Backend when flags are `false` | Skips both checks | `delivery-challan.service.ts:2937, 2955-2984` | **Does NOT block.** RM users can QC any DC. |
| Frontend `ActiveCustodyBoard` | Hides `Inspect QC`, shows `Do QC in Production` if **all** pending lines have `qcMode === 'PRODUCTION'` | `ActiveCustodyBoard.tsx:759-772`, `vendorDcQcMode.ts:21-28` | Blocks button click for all-`PRODUCTION` DCs (only when `VENDOR_DC_V2_ENABLED=true` enriches `findAll()`). |
| Frontend `QcInspectionModal` | Skips inputs and submission for lines with `qcMode === 'PRODUCTION'` | `QcInspectionModal.tsx:96-103, 130-132, 356-360` | Blocks per-line QC submission inside modal. |

**Gaps against Po's requirement:**

1. **No binary Production switch exists yet** — currently split across `verification_mode` (`SINGLE`/`DUAL`) + `qc_mode` (`RM`/`BOTH`/`PRODUCTION`) + two env flags (`VENDOR_DC_V2_ENABLED`, `INTEGRATION_QC_VERDICT_ENABLED`).
2. **New-vendor rework DC is NOT blocked** — `reDispatchReworkItem()` (`delivery-challan.service.ts:3510-3524`) does not copy `requestId` to the new DC's line item, so RM can manually QC it.
3. **Administrative Closure is NOT blocked** — `closeChallan()` (`delivery-challan.service.ts:3568-3590`) can close a Production-`ON` DC while `qcPendingQty > 0`.
4. **`findOne()` does not enrich `qcMode`** — only `findAll()` (`delivery-challan.service.ts:2138-2166`) attaches `qcMode`. If a user opens a DC detail view backed by `findOne()`, `qcMode` is `undefined`.

---

## 6. Live Data, Migration Dependencies & Rollback Risk

Because this audit is strictly read-only and **no DB queries were run**, exact live row counts in production Neon DB are **not verified here** and must be checked (read-only `SELECT COUNT(*)`) before any deployment/cleanup.

| Object | Depends On | Rollback Risk | Notes |
| --- | --- | --- | --- |
| `vendor_dc_requests` (table) | Created by `1795300000000`; auto-run at boot (`run-migrations.ts:107-110`); referenced by `vendor.service.ts:210` & `delivery-challan.service.ts:4622, 4786` | **HIGH if dropped** | Any live request rows, `request_id` links, or `rm_verdict_*` records would be lost. **Do NOT run `.down()` on prod.** |
| `delivery_challan_items.request_id` (column) | Created by `1795300000000`; FK-free UUID with unique partial index | **MEDIUM if dropped** | Breaks links between live DCs and Production requests. Keep. |
| `vendor_dc_qc_verdicts` (table) | Created by `1795400000000`; FK `ON DELETE RESTRICT` to `vendor_dc_requests.request_id` | **HIGH if dropped** | Loses Production verdict audit trail & idempotency keys. Keep. |
| `qc_mode`, `rm_verdict_*` on `vendor_dc_requests` | Created by `1795500000000`; nullable | **LOW to ignore, HIGH to drop** | Keep columns read-only in schema; stop writing `BOTH`/`rm_verdict_*`. Zero data loss. |
| `source_dc_item_id`, `request_id`, `rework_ref`, `parent_rework_ref` on `dc_rework_items` | Created by `1795500000000`; nullable | **MEDIUM if dropped** | Needed for rework chain traceability. Keep. |
| `cycle_*` counters on `dc_rework_items` | Created by `1795600000000`; `NOT NULL DEFAULT 0` | **LOW to keep** | Default `0`, safe for all existing RM rework rows. |

**Safe Rollback Strategy:** Roll back **application code/env flags only** — **never** run migration `.down()` scripts on production DB. All 4 migrations are purely additive (new tables + nullable columns + default-`0` columns).

---

## 7. Smallest RM Change Needed & Safe Deploy Order

### 7.1 Smallest RM Change (once Po confirms Section 8 decisions)

1. **Binary Production switch storage (reuse existing schema, no destructive migration):**
   - Accept explicit switch/mode on `POST /api/integration/vendor-dc-requests` and persist it cleanly (reusing `qc_mode` as `'PRODUCTION'` = ON, `'RM'` = OFF — or adding a nullable boolean if Po prefers — with zero drop of existing columns).
   - Remove active `BOTH` mode writes/UI badges (`QcInspectionModal`, `ActiveCustodyBoard`, `ReconciliationGrid`, `vendorDcQcMode.ts`, `delivery-challan.service.ts:3030-3036`).
2. **Hard RM QC block for ON requests:**
   - In `qcInspectChallanInTransaction` (`delivery-challan.service.ts:2955-2984`): reject manual QC (`409`) whenever linked line has Production switch `ON`. Allow normal RM QC when `OFF`.
   - Enrich `qcMode` (or switch flag) in `findOne()` as well as `findAll()`.
   - Copy linkage (pending Po decision #3) onto **new-vendor rework DCs** so RM cannot bypass QC on them.
   - Guard `closeChallan()` against closing an `ON` DC with `qcPendingQty > 0` (pending Po decision #4).
3. **Support all 3 Production verdict outcomes in `POST /api/integration/vendor-dc-requests/:requestId/qc-verdict`:**
   - `PASS`: pass qty, close line when accounted.
   - `REWORK`: create `dc_rework_items` (same vendor keeps DC number; new vendor gets new DC number).
   - `CLOSE_FAILED_NO_REWORK`: record failed/closed qty in a terminal `dc_rework_items` status (additive enum/string value, e.g., `CLOSED_NO_REWORK`) without creating a rework DC — requires **1 small additive migration** only if a DB check constraint or new audit column is added (`dc_rework_items.rework_status` is currently unconstrained `varchar(30)`).
   - Fix `dcLineClosed` calculation in `GET /api/integration/vendor-dc-requests/:requestId` so a `RE_DISPATCHED` rework is not treated as closed before its rework returns/closes.
4. **Consolidate overlapping flags:** Move toward one verdict/request switch check instead of split `VENDOR_DC_V2_ENABLED` + `INTEGRATION_QC_VERDICT_ENABLED`.

### 7.2 Safe Deploy Order

1. **Read-only prod pre-check (Po/Admin):** Query row counts for `vendor_dc_requests` (grouped by `status`, `verification_mode`, `qc_mode`), `vendor_dc_qc_verdicts`, and `dc_rework_items` where `request_id IS NOT NULL`. Confirm current Render env flag values.
2. **Backfill plan (only if legacy `qc_mode IS NULL` rows exist):** Decide mapping for existing rows (see Po Decision #2) before flipping behavior.
3. **Deploy RM backend (additive, flags stay safe):** Backwards-compatible handling of existing rows + all 3 verdict actions + hard ON-request QC block + `findOne` enrichment.
4. **Deploy RM frontend:** Binary Production switch labels (`Do QC in Production` vs `RM QC`), remove `BOTH` UI copy, verify manual DC flow.
5. **Deploy Production app changes** aligned to the finalized contract (3 verdict actions + binary switch).
6. **Verify on staging/single live pilot request** (1 OFF request, 1 ON pass, 1 ON rework same-vendor, 1 ON rework new-vendor, 1 ON close-failed-no-rework, 1 manual DC).
7. **Enable env flags** on Render once Po signs off.

---

## 8. Open Decisions Required from Po (Do Not Assume)

Before writing any code, please confirm these 5 items:

1. **Terminal status & contract for "close failed qty without rework DC"**
   - *Option A (Recommended):* Add an explicit `action` (`PASS` | `REWORK` | `CLOSE_FAILED_NO_REWORK`) to `POST .../qc-verdict`, and store closed-failed items in `dc_rework_items` with terminal status `CLOSED_NO_REWORK` (no rework DC created; `dcLineClosed = true`). *Consequence:* Full audit trail in `dc_rework_items` + `vendor_dc_qc_verdicts`, zero schema drop.
   - *Option B:* Do not insert into `dc_rework_items` for closed-failed qty; only record it in `vendor_dc_qc_verdicts` + `qcRejectedQty`. *Consequence:* Smaller write path, but RM Rework Queue has no history of scrapped/closed-failed qty.
2. **Handling existing `BOTH` mode, `verification_mode` (`SINGLE`/`DUAL`), and legacy `qc_mode IS NULL` rows**
   - *Option A (Recommended):* Retire `BOTH` from code/UI (keep `rm_verdict_*` columns read-only in DB); map new requests to binary switch (`OFF` = `qc_mode='RM'`, `ON` = `qc_mode='PRODUCTION'`). For legacy rows where `qc_mode IS NULL`, map `SINGLE` → `ON` and `DUAL` → `OFF` explicitly after checking live counts. *Consequence:* Zero data loss, removes 3-way ambiguity.
   - *Option B:* Add a new `production_qc_enabled boolean` column alongside `qc_mode`. *Consequence:* Clearer column name, requires an additive migration and backfill.
3. **Should a new-vendor rework DC inherit Production switch `ON`?**
   - *Option A (Recommended):* Yes — copy request linkage (via `rework_ref` or a dedicated column since `delivery_challan_items.request_id` has a unique index!) onto the new-vendor rework DC item so RM cannot manually QC it. *Consequence:* Prevents QC bypass; requires careful handling of the `IDX_dci_request_id` unique index.
   - *Option B:* Leave new-vendor rework DCs unlinked. *Consequence:* RM could accidentally QC a Production-managed rework DC.
4. **Manual Administrative Closure (`PATCH /api/delivery-challans/:id/close`) on `ON` requests**
   - *Option A (Recommended):* Block `closeChallan` with `409` on `ON` request DCs while `qcPendingQty > 0` (unless overridden by `ADMIN`? specify if needed). *Consequence:* Prevents RM from closing an `ON` DC before Production enters QC.
   - *Option B:* Keep `closeChallan` unguarded. *Consequence:* Risk of prematurely closing an active Production-QC DC.
5. **Manual DC duplicate/link-suggestion modal (`Type1DispatchWizard.tsx:705-709`)**
   - *Option A:* Keep the warning/suggestion modal when a manual DC fuzzy-matches a `PENDING` Production request. *Consequence:* Helps prevent accidental duplicate DCs, but slightly changes manual DC submit UX when a matching request is pending.
   - *Option B (Recommended if "exact as today" is strict):* Disable the submit intercept and rely only on the optional `Link existing DC` button in `Vendor DC Info`. *Consequence:* Existing manual DC submit flow stays 100% untouched.

---

## 9. DONE / NOT DONE Checklist

- [x] **DONE** — Identified all 11 integration commits from `git log` (the 5 requested + 6 related: `cca807e`, `afe2d58`, `ccae208`, `63822e2`, `adaf0c3`, `5161591`).
- [x] **DONE** — Classified every integration endpoint, internal UI endpoint, screen, migration, and env flag as `KEEP` / `CHANGE` / `REMOVE` with `file:line` evidence (Section 2).
- [x] **DONE** — Documented every change made to existing RM behaviour (`delivery-challan.service.ts:171-689, 2091, 2138-2166, 2379-2382, 2780-2796, 2857-3277, 3374-3466, 4529-4646, 4714-4807`, `vendor.service.ts:208-218`, `run-migrations.ts:19-22, 107-125`, `Type1DispatchWizard.tsx:245-246, 615-732`, `ActiveCustodyBoard.tsx:676-685, 759-807`, `ReconciliationGrid.tsx:161-170`, `QcInspectionModal.tsx:96-135, 315-360, 550-564`, `Sidebar.tsx:184-205, 253, 344-348`).
- [x] **DONE** — Documented rework closure lifecycle and confirmed Administrative Closure (`closeChallan` at `delivery-challan.service.ts:3568-3590`, `ChallanClosureModal.tsx:1-127`, `DockReceiptWorkspace.tsx:615-792`) does **not** work on rework qty.
- [x] **DONE** — Verified current RM QC blocking (`delivery-challan.service.ts:2955-2984`, `ActiveCustodyBoard.tsx:759-772`, `QcInspectionModal.tsx:96-135`) and listed 4 gaps (flag dependency, new-vendor rework DC bypass at `delivery-challan.service.ts:3510-3524`, unguarded `closeChallan`, `findOne` missing `qcMode`).
- [x] **DONE** — Assessed migration dependencies & rollback risk without writing to DB (`1795300000000`–`1795600000000`, `run-migrations.ts:107-125`).
- [x] **DONE** — Proposed smallest RM change, safe deploy order, and 5 open Po decisions with options/consequences/recommendations.
- [ ] **NOT DONE (by rule — read-only audit):** Live production DB row counts (`SELECT COUNT(*)`) not queried; verify current Render env flag values before deploy.
- [ ] **NOT DONE (by rule — no test runs):** Test suite / Neon tests not executed.
- [ ] **NOT DONE (by rule — no code changes):** No code, schema, data, config, commit, or push changes made. Only `docs/audit/VENDOR_DC_AUDIT_RM.md` was created.
