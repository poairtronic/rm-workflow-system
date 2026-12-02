# V-SMART RM to Velan Production — Read-Only Integration Audit Report

> **Scope & Method:** Read-only code and database inspection of `V-SMART RM` (`rm-workflow-system`). No application code, database schema, configuration, or API was modified, and no test suites were executed.
> **Database Note:** Live schema and volume checks were executed read-only against the configured local PostgreSQL database (`localhost/rm_workflow_db`). Production/Render database volumes are not accessible from this workspace and are noted accordingly.

---

## 1. SC Data Model

V-SMART RM splits Sales Contract (internally named **Sales Order Component / SC**) data across three header/parent tables and two child item/snapshot tables:

### 1.1 SC Header & Parent Tables

| Domain Concept            | Table                    | Entity File                                                                                                                                | Column(s) & Types                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Notes / Evidence                                                                                                                                                                                                                                                                                                                     |
| :------------------------ | :----------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SC Header**             | `sales_order_components` | [sc.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/sc/entities/sc.entity.ts#L36-L127)                   | `id` (`uuid` PK)<br>`sc_number` (`varchar(100)`, indexed)<br>`po_id` (`uuid` FK → `purchase_orders.id`, `ON DELETE RESTRICT`)<br>`product_name` (`varchar(150)`)<br>`description` (`varchar(255)`, nullable)<br>`drawing_number` (`varchar(100)`, nullable)<br>`target_quantity` (`numeric(12,3)`, default `1`)<br>`status` (`varchar(50)`, default `'DRAFT'`, indexed)<br>`completed_at` (`timestamptz`, nullable)<br>`completed_by_id` (`uuid`, nullable FK → `users.id`)<br>`completion_remarks` (`text`, nullable)<br>`created_at` (`timestamp`, auto)<br>`updated_at` (`timestamp`, auto)                     | Unique constraint `UQ_po_sc_number` on `(po_id, sc_number)` ([sc.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/sc/entities/sc.entity.ts#L37)). **Note:** `sc_number` is unique per PO, not globally unique across POs. **No `version` or `revision` column exists on `sales_order_components`.** |
| **PO Header**             | `purchase_orders`        | [po.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/po/entities/po.entity.ts#L15-L54)                    | `id` (`uuid` PK)<br>`po_number` (`varchar(100)`, unique)<br>`customer_id` (`uuid`, nullable FK → `customers.id`, `ON DELETE SET NULL`)<br>`external_reference` (`varchar(150)`, nullable)<br>`reference_date` (`date`, nullable)<br>`remarks` (`varchar(255)`, nullable)<br>`created_at` (`timestamp`)<br>`updated_at` (`timestamp`)                                                                                                                                                                                                                                                                               | PO number and PO `reference_date` live here, not on `sales_order_components`.                                                                                                                                                                                                                                                        |
| **Customer**              | `customers`              | [customer.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/customers/entities/customer.entity.ts#L12-L45) | `id` (`uuid` PK)<br>`name` (`varchar(150)`, indexed)<br>`code` (`varchar(50)`, unique)<br>`contact_person` (`varchar(100)`, nullable)<br>`email` (`varchar(150)`, nullable)<br>`phone` (`varchar(50)`, nullable)<br>`is_active` (`boolean`, default `true`)<br>`created_at`, `updated_at`                                                                                                                                                                                                                                                                                                                          | Linked via `purchase_orders.customer_id`.                                                                                                                                                                                                                                                                                            |
| **RM Requisition Header** | `rm_requests`            | [rm-request.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/entities/rm-request.entity.ts#L31-L121)   | `id` (`uuid` PK)<br>`po_id` (`uuid`, nullable FK → `purchase_orders.id`)<br>`sc_id` (`uuid`, unique, nullable FK → `sales_order_components.id`, `ON DELETE CASCADE`)<br>`form_type` (`varchar(20)`, `'SC'` or `'PO'`, default `'SC'`)<br>`created_by_id` (`uuid` FK → `users.id`)<br>`status` (`varchar(50)`, default `'DRAFT'`)<br>`revision_number` (`int`, default `1`)<br>`submitted_at` (`timestamptz`, nullable)<br>`reviewed_at` (`timestamptz`, nullable)<br>`reviewed_by_id` (`uuid`, nullable)<br>`completed_at` (`timestamptz`, nullable)<br>`remarks` (`text`, nullable)<br>`created_at`, `updated_at` | 1:1 with `sales_order_components` via `sc_id`. **Important:** `rm_requests.revision_number` defaults to `1` and is **never incremented** anywhere in backend service code.                                                                                                                                                           |
| **Legacy Join Table**     | `rm_form_scs`            | [rm-form-sc.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/entities/rm-form-sc.entity.ts#L14-L38)    | `id` (`uuid`), `rm_form_id` (`uuid`), `sc_id` (`uuid`), `created_at`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Unique on `(rm_form_id, sc_id)`. Not populated by the current draft/submit workflow (`createDraftRm` / `updateDraftRm`), only cleaned up during deletion ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L1210)).                                                           |

### 1.2 SC Child Items (`rm_items`) & Snapshots (`rm_item_snapshots`)

There is no separate `sc_items` table; SC line items are stored in `rm_items` ([rm-item.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/entities/rm-item.entity.ts#L25-L189)):

| Field / Concept              | Column in `rm_items`                                                                                                                                                                                                                                                                                                             | Type & Nullable                                                                                                                                     | Notes / Evidence                                                                                                                                                                                                                                                                                                                                                                                              |
| :--------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Stable Item ID**           | `id`                                                                                                                                                                                                                                                                                                                             | `uuid` PK                                                                                                                                           | UUID generated on insert; referenced by `material_issue_items.rm_item_id`, `material_consumptions.rm_item_id`, `material_return_items.rm_item_id`, `additional_material_request_items.rm_item_id`, and `rm_item_snapshots.rm_item_id`. See Section 6 for edit stability caveats.                                                                                                                              |
| **Parent Links**             | `rm_form_id`, `sc_id`                                                                                                                                                                                                                                                                                                            | `uuid` (FKs)                                                                                                                                        | `rm_form_id` → `rm_requests.id` (`CASCADE`), `sc_id` → `sales_order_components.id` (`CASCADE`, nullable in schema, populated by `RmService`).                                                                                                                                                                                                                                                                 |
| **RM Product Master ID**     | `mapped_product_id`                                                                                                                                                                                                                                                                                                              | `uuid`, nullable FK → `products.id`                                                                                                                 | Set on `createDraftRm`/`updateDraftRm` and on Stores `reviewRm` / `createIssue` substitution.                                                                                                                                                                                                                                                                                                                 |
| **RM Product Name**          | `material`                                                                                                                                                                                                                                                                                                                       | `varchar(100)` NOT NULL                                                                                                                             | Denormalized copy of `products.name` at creation/substitution ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L543)).                                                                                                                                                                                                                                |
| **Part Name**                | `part_name`                                                                                                                                                                                                                                                                                                                      | `varchar(255)`, nullable                                                                                                                            | Entered in RM Creation UI (`Part Name *`). Falls back to `remarks` if omitted ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L555)).                                                                                                                                                                                                                |
| **Auto Part Number**         | `part_number`                                                                                                                                                                                                                                                                                                                    | `varchar(100)`, nullable                                                                                                                            | Format `PRD 001`, `PRD 002`, etc. Generated client-side using `GET /api/rm/next-part-number` ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L109-L155); [RmCreationWorkspace.tsx](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/frontend/src/pages/RmCreationWorkspace.tsx#L35-L50)). Editable free text; no DB uniqueness constraint. |
| **Spec / Grade**             | `grade`, `size`                                                                                                                                                                                                                                                                                                                  | `varchar(100)`, nullable                                                                                                                            | In `createDraftRm`/`updateDraftRm`, `dto.spec` is written to **both** `grade` and `size` ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L546-L547)).                                                                                                                                                                                                |
| **Description**              | `description`                                                                                                                                                                                                                                                                                                                    | `text`, nullable                                                                                                                                    | Optional machining/cutting note ([rm-item.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/entities/rm-item.entity.ts#L72-L73)).                                                                                                                                                                                                                                          |
| **Qty per Unit**             | **DOES NOT EXIST**                                                                                                                                                                                                                                                                                                               | —                                                                                                                                                   | Not stored in DB. Computed/used only in frontend (`RmCreationWorkspace.tsx`) before multiplying by `targetQuantity` and `isSet`.                                                                                                                                                                                                                                                                              |
| **SET (`x2`) Flag**          | **DOES NOT EXIST**                                                                                                                                                                                                                                                                                                               | —                                                                                                                                                   | Not stored in DB. Exists only as ephemeral React state `RMItemForm.isSet` ([RmCreationWorkspace.tsx](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/frontend/src/pages/RmCreationWorkspace.tsx#L23)).                                                                                                                                                                                             |
| **Total NOS**                | `quantity`                                                                                                                                                                                                                                                                                                                       | `numeric(12,3)` NOT NULL                                                                                                                            | Stores the pre-multiplied total required quantity (e.g., `perUnit * (isSet ? 2 : 1) * targetQuantity`).                                                                                                                                                                                                                                                                                                       |
| **UOM**                      | `weight_unit`                                                                                                                                                                                                                                                                                                                    | `varchar(20)`, default `'NOS'`                                                                                                                      | Note: `createDraftRm`/`updateDraftRm` does not copy `product.uom` into `weight_unit` (so it stays `'NOS'` unless set via legacy `addRmItem` or ECR issue).                                                                                                                                                                                                                                                    |
| **Other `rm_items` Columns** | `material_type` (`varchar(50)`, default `'ROUND_BAR'`), `length`/`width`/`thickness`/`diameter` (`numeric(10,2)`), `weight` (`numeric(12,3)`), `remarks` (`text`), `original_material`, `original_grade`, `original_size`, `original_quantity`, `availability_status`, `available_quantity_snapshot`, `created_at`, `updated_at` | —                                                                                                                                                   | `original_*` columns preserve the originally requested values before Stores substitution in `MaterialIssueService.createIssue` ([material-issue.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/material-issue/material-issue.service.ts#L207-L210)).                                                                                                                      |
| **Item Revision Snapshots**  | `rm_item_snapshots`                                                                                                                                                                                                                                                                                                              | [rm-item-snapshot.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/entities/rm-item-snapshot.entity.ts#L19-L96) | Stores `rm_item_id`, `rm_form_id`, `revision_number` (`int`), `change_type` (`ORIGINAL_SUBMISSION` / `DESIGNER_REVISION`), `changed_by_id`, `material`, `material_type`, `grade`, `quantity`, `size`, dimensions, `weight_unit`, `revision_reason`, `created_at`. Note: `part_number`, `part_name`, and `description` are **not** captured in `rm_item_snapshots`.                                            |

---

## 2. SET Handling

- **Where the SET flag is stored:** **DOES NOT EXIST** in the backend or database (`rm_items`, `sales_order_components`, `DraftRmItemDto`, and `CreateRmItemDto` have no `isSet` / `is_set` / `multiplier` field). It exists **only** as transient frontend state `RMItemForm.isSet?: boolean` in [RmCreationWorkspace.tsx](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/frontend/src/pages/RmCreationWorkspace.tsx#L23).
- **How `total NOS` is computed:** Computed client-side in `performSaveDraft()` ([RmCreationWorkspace.tsx](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/frontend/src/pages/RmCreationWorkspace.tsx#L495-L508)) and rendered live in lines 984–1018:
  ```ts
  const perUnit = Number(item.quantity || 0);
  const multiplier = item.isSet ? 2 : 1;
  const totalQty = Math.round(perUnit * multiplier * targetQty * 1000) / 1000;
  ```
  - Example: `targetQuantity = 50`, `APG` `1` per unit (`isSet = false`) → `1 * 1 * 50 = 50` written to `rm_items.quantity`.
  - Example: `targetQuantity = 50`, `SRG` `1` per unit (`isSet = true`) → `1 * 2 * 50 = 100` written to `rm_items.quantity`.
  - **Reload Bug Caveat:** When editing an existing draft (`loadExistingDraft`, [RmCreationWorkspace.tsx](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/frontend/src/pages/RmCreationWorkspace.tsx#L218-L230)), the UI divides `item.quantity / targetQty` and sets `isSet` to `undefined` (falsy). It does not know whether the saved `quantity` already included `×2`.
- **Which product families can be SET:**
  - **Backend / Database:** **DOES NOT EXIST** — `product_families` has no `is_set` or multiplier column ([product-family.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/inventory/entities/product-family.entity.ts#L15-L44)), and the local database has no `SRG`, `SPG`, `SD`, or `APG` family records.
  - **Frontend Heuristic:** Three frontend files hardcode a case-insensitive keyword check across `partName` (and in traceability views, `material`, `remarks`, `weightUnit`) for `set`, `disc`, `pair`, `spg`, `srg`, `sp `, `sr ` (note: `sd` and `apg` are **not** in these regex/string checks):
    - Auto-check on typing `partName`: [RmCreationWorkspace.tsx](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/frontend/src/pages/RmCreationWorkspace.tsx#L415-L417) (`/set|disc|pair|spg|srg|^sp\s|^sr\s/i`)
    - Display badge `Set Pair (2 Nos)`: [ScChildItemMatrix.tsx](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/frontend/src/components/traceability/ScChildItemMatrix.tsx#L17-L30) and [ScListTable.tsx](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/frontend/src/components/traceability/ScListTable.tsx#L462-L470)
    - User can also manually toggle the `SET (×2)` checkbox for any item in `RmCreationWorkspace.tsx`.
    - `APG _Jet Press`, `APG _SD`, and `SPG` appear as rework route template keys in [ReworkSubmitModal.tsx](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/frontend/src/components/rework/ReworkSubmitModal.tsx#L22-L31).
- **Naming of high-side / low-side halves:** **DOES NOT EXIST** anywhere in the backend, frontend, or database.

---

## 3. Extension-Type Products

- **DOES NOT EXIST.** There is no extension flag, product type, category, attribute, or naming rule for extension-type products anywhere in the backend entities, DTOs, services, or frontend business logic.
- The only occurrence of the word `EXTENSION` is as placeholder help text (`e.g. PRD-EXTENSION 25MM` / `EXTENSION - 25 mm`) in [ProductsMasterWorkspace.tsx](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/frontend/src/pages/ProductsMasterWorkspace.tsx#L1024-L1101).
- Read-only DB query `SELECT COUNT(*) FROM products WHERE name ILIKE '%ext%' OR code ILIKE '%ext%'` returned `0`.

---

## 4. Product Master (`products`)

Table: `products` ([product.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/inventory/entities/product.entity.ts#L18-L84)), managed via [ProductsController](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/master-data/controllers/products.controller.ts#L26-L131) and [MasterDataService](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/master-data/master-data.service.ts#L506-L878).

- **Is the product name unique?** **Yes.** Enforced at DB level (`@Column({ length: 255, unique: true })` in `product.entity.ts` L43-44) and case-insensitively in `MasterDataService.createProduct` / `updateProduct` (`LOWER(p.name) = LOWER(:name)` in `master-data.service.ts` L554-563, L844-858). `code` and `barcode` also have DB `unique: true` constraints.
- **Can a product be renamed?** **Yes.** `PATCH /api/products/:id` (`ADMIN`, `STORES`, `GENERAL_MANAGER`) updates `products.name` ([master-data.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/master-data/master-data.service.ts#L844-L858)). **Caveat:** renaming `products.name` does **not** update historical `rm_items.material` or `rm_items.original_material` text columns.
- **Is there a stable product ID?** **Yes:** `products.id` (`uuid` primary key), referenced by `rm_items.mapped_product_id` (and `stock_balances.product_id`, `stock_transactions.product_id`, `delivery_challan_items.product_id`). Deletion is blocked if referenced by stock transactions, positive balances, DCs, general issues, or `rm_items.mapped_product_id` ([master-data.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/master-data/master-data.service.ts#L880-L950)).
- **Can two items on one SC use the same product?**
  - **Database schema:** No unique constraint prevents duplicate `(sc_id, mapped_product_id)` in `rm_items`.
  - **Application logic:** **Blocked in normal Designer workflow.**
    - Frontend `validateForm()` rejects duplicate `productId` within an SC card ([RmCreationWorkspace.tsx](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/frontend/src/pages/RmCreationWorkspace.tsx#L461-L465)).
    - `RmService.createDraftRm` throws `BadRequestException` for non-`ADMIN` if `(rmFormId, mappedProductId)` already exists, and overwrites the existing item in-place if `ADMIN` ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L521-L538)).
    - `RmService.updateDraftRm` matches incoming items by `mappedProductId` first, coalescing into the existing row ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L783-L786)).
    - Exception: Legacy `POST /api/rm/:id/items` (`addRmItem`) does not populate `mappedProductId` or check duplicates.

---

## 5. SC Status Vocabulary and Transitions

### 5.1 Status Enum (`ScStatus`)

Defined in [sc.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/sc/entities/sc.entity.ts#L23-L34):
`DRAFT`, `SUBMITTED`, `STORES_PENDING`, `PARTIALLY_ISSUED`, `ISSUED`, `IN_PRODUCTION`, `ADDITIONAL_REQUEST`, `COMPLETED`, `CLOSED`, `REJECTED`.

**Legacy / Seeded Non-Enum Statuses Observed:**

- `ACTIVE` exists in **5 of 9** rows in the local database `sales_order_components` table and is explicitly whitelisted in `MaterialIssueService.createIssue` ([material-issue.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/material-issue/material-issue.service.ts#L83)).
- `'REVIEWED'` is also whitelisted in [material-issue.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/material-issue/material-issue.service.ts#L79), and `'STORES_ISSUED_PARTIALLY'`, `'STORES_ISSUED'`, `'PRODUCTION_RECEIVED'` appear in [rework.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rework/rework.service.ts#L29-L36).

Paired `RmRequestStatus` ([rm-request.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/entities/rm-request.entity.ts#L23-L29)): `DRAFT`, `SUBMITTED`, `REVIEWED`, `COMPLETED`, `REJECTED`.

### 5.2 Transitions & Actors

| Transition                                                                                                                                                  | Trigger Endpoint                                            | Allowed Roles                                                                                             | Behavior & Side Effects                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| :---------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `(new)` → `DRAFT`                                                                                                                                           | `POST /api/sc` or `POST /api/rm/draft`                      | `ADMIN`, `DESIGNER`, `STORES` (`POST /api/sc`) / `PRODUCTION`, `DESIGNER`, `ADMIN` (`POST /api/rm/draft`) | Creates SC (and `RmRequest` if via `/api/rm/draft`). `DRAFT` RM requests are hidden from non-`ADMIN`/non-`DESIGNER` in `GET /api/rm` ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L249-L251)), **but `GET /api/sc` does NOT filter out `DRAFT` SCs**.                                                                                                                                                            |
| `DRAFT` → `SUBMITTED`                                                                                                                                       | `POST /api/rm/:id/submit` or `POST /api/rm/po/:poId/submit` | `PRODUCTION`, `DESIGNER`, `ADMIN`                                                                         | Sets `rm_requests.status = 'SUBMITTED'`, `submitted_at = NOW()`, `sc.status = 'SUBMITTED'`; creates `rm_item_snapshots` (in `submitDraftRmByPo` only).                                                                                                                                                                                                                                                                                                                       |
| `SUBMITTED` → `STORES_PENDING`                                                                                                                              | `POST /api/rm/:id/review`                                   | `STORES`, `ADMIN`                                                                                         | Stores maps/confirms products (`mapped_product_id`, `availability_status`, `available_quantity_snapshot`), sets `rm_requests.status = 'REVIEWED'`, `reviewed_at`, `reviewed_by_id`, and `sc.status = 'STORES_PENDING'` ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L283-L376)).                                                                                                                                 |
| `SUBMITTED` / `REVIEWED` → `REJECTED`                                                                                                                       | `POST /api/rm/:id/reject`                                   | `STORES`, `ADMIN`                                                                                         | Sets `rm_requests.status = 'REJECTED'` and `sc.status = 'REJECTED'` ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L378-L421)). **Meaning of `REJECTED`:** Stores rejected the RM requisition back to Design. Calling `POST /api/rm/draft` or `PUT /api/rm/po/:poId/draft` resets `rm.status` to `DRAFT` (Note: `createDraftRm` deletes all `rm_items` on reset at L507; `updateDraftRm` preserves/upserts items). |
| `STORES_PENDING` / `SUBMITTED` / `PARTIALLY_ISSUED` / `IN_PRODUCTION` / `ADDITIONAL_REQUEST` / `ACTIVE` → `PARTIALLY_ISSUED` or `ISSUED` or `IN_PRODUCTION` | `POST /api/material-issues`                                 | `STORES`, `ADMIN`                                                                                         | For `INITIAL_ISSUE`: if `totalIssued < totalRequested`, `sc.status = 'PARTIALLY_ISSUED'`, `rm.status = 'REVIEWED'`. If `totalIssued >= totalRequested`, `sc.status = 'IN_PRODUCTION'` (if production receipts exist) else `'ISSUED'`, and `rm.status = 'COMPLETED'` ([material-issue.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/material-issue/material-issue.service.ts#L362-L377)).                                                |
| `ISSUED` / `PARTIALLY_ISSUED` → `IN_PRODUCTION`                                                                                                             | `POST /api/production/receipt`                              | `PRODUCTION`, `STORES`, `ADMIN`                                                                           | When `totalIssued >= totalRequested`, sets `sc.status = 'IN_PRODUCTION'`; otherwise maintains `'PARTIALLY_ISSUED'` ([production.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/production/production.service.ts#L203-L214)).                                                                                                                                                                                                             |
| Any (except `COMPLETED`) → `ADDITIONAL_REQUEST`                                                                                                             | `POST /api/additional-requests`                             | `PRODUCTION`, `DESIGNER`, `ADMIN`                                                                         | Sets `sc.status = 'ADDITIONAL_REQUEST'` ([additional-request.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/additional-request/additional-request.service.ts#L154)). Rejecting the request reverts `sc.status` to `'IN_PRODUCTION'` (L307-310).                                                                                                                                                                                          |
| `IN_PRODUCTION` / `ADDITIONAL_REQUEST` → `COMPLETED`                                                                                                        | `POST /api/sc/:id/complete`                                 | `PRODUCTION`, `ADMIN`                                                                                     | Requires no pending additional requests, no `PENDING_STORE_ACK` returns, and `unaccounted === 0` ([sc.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/sc/sc.service.ts#L193-L238)).                                                                                                                                                                                                                                                       |
| `COMPLETED` → `CLOSED`                                                                                                                                      | `POST /api/sc/:id/close`                                    | `STORES`, `PRODUCTION`, `ADMIN`                                                                           | Final closure ([sc.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/sc/sc.service.ts#L280-L286)).                                                                                                                                                                                                                                                                                                                                          |

### 5.3 "Approved / Ready for Production", `DRAFT`, `REJECTED`, Cancellation & Deletion

- **Which statuses mean "approved / ready for production":**
  - There is **no** explicit "Design Approved" or "Released to Production" boolean/status.
  - **In RM's own shop-floor queue** (`GET /api/sc/production/grouped`, [sc.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/sc/sc.service.ts#L346-L363)), RM treats `ISSUED`, `PARTIALLY_ISSUED`, and `IN_PRODUCTION` as active for Production receipt/consumption.
  - **In terms of BOM approval:** `SUBMITTED` (submitted by Design), `STORES_PENDING` (reviewed/mapped by Stores), and downstream (`PARTIALLY_ISSUED`, `ISSUED`, `IN_PRODUCTION`, `ADDITIONAL_REQUEST`, `COMPLETED`, `CLOSED`) represent SCs past `DRAFT` and not `REJECTED`. Note that legacy `ACTIVE` SCs also exist in DB.
- **What `DRAFT` means:** Unsubmitted work-in-progress by Designer/Production; items can still be freely added/edited/deleted; not yet visible in Stores queue (`GET /api/rm/stores/queue`).
- **What `REJECTED` means:** Stores rejected the submitted/reviewed RM requisition; returned to Design for correction/resubmission.
- **Cancellation behavior:** **DOES NOT EXIST.** `ScStatus` has no `CANCELLED` value.
- **Deletion behavior:** **Hard delete** (`DELETE FROM ...`). `DELETE /api/sc/:id` (`ADMIN`, `DESIGNER`, `SENIOR_MANAGER`, `GENERAL_MANAGER`), `DELETE /api/rm/:id`, `DELETE /api/rm/po/:poId`, and `DELETE /api/po/:id` permanently remove `rm_item_snapshots`, `rm_form_sc`, `rm_items`, `rm_requests`, `additional_material_requests`, `attachments`, and `sales_order_components` inside a DB transaction, **blocked** (`400 BadRequestException`) only if `material_issues`, `delivery_challans`/`delivery_challan_items`, or `material_consumptions` exist for the SC ([sc.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/sc/sc.service.ts#L383-L444)).

---

## 6. Edit / Delete Behavior After Approval or Submit

- **Can items be added, edited, deleted, or reordered after submit/review?**
  - **Non-ADMIN roles (`DESIGNER`, `PRODUCTION`):**
    - `PUT /api/rm/po/:poId/draft` throws `ConflictException` if the SC's `RmRequest` is not `DRAFT` or `REJECTED` ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L738-L742)).
    - `POST /api/rm/:id/items`, `PATCH /api/rm/:id/items/:itemId`, `DELETE /api/rm/:id/items/:itemId` call `StateMachineValidator.assertRmDraft` which blocks `SUBMITTED` (note: `assertRmDraft` only checks `status === SUBMITTED` in [state-machine-validator.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/common/utils/state-machine-validator.ts#L22-L31), though `updateDraftRm` filters for `DRAFT`/`REJECTED`).
    - **However**, `AdditionalRequestService.createRequest` (`POST /api/additional-requests`, allowed for `PRODUCTION`/`DESIGNER`/`ADMIN`) can **insert new `rm_items`** after submit/issue if `productId` is not yet on the SC ([additional-request.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/additional-request/additional-request.service.ts#L87-L129)).
  - **`ADMIN` role:**
    - **Can edit, add, and delete items even when `RmRequest` is `SUBMITTED`, `REVIEWED`, or `COMPLETED`** via `PUT /api/rm/po/:poId/draft` ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L688-L693)), `PATCH /api/rm/:id/items/:itemId` (L1302-1304), and `POST /api/rm/po/:poId/submit` (L878-886).
  - **Stores substitution & ECR issue:**
    - `MaterialIssueService.createIssue` can mutate `rm_items.mapped_product_id`, `rm_items.material`, and `rm_items.quantity` in-place during stock issue ([material-issue.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/material-issue/material-issue.service.ts#L203-L217)).
    - `EcrIssuesService.issue` can insert new `rm_items` on an existing SC ([ecr-issues.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/ecr-issues/ecr-issues.service.ts#L758-L781)).
  - **Reordering:** **DOES NOT EXIST.** `rm_items` has no `sort_order` / `line_number` / `sequence` column; queries return items in DB heap order unless ordered by `created_at` or `id`.
- **Are item IDs (`rm_items.id`) stable across edits?**
  - **Partially stable, with important exceptions:**
    - In `updateDraftRm` ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L770-L848)), existing items are matched by `mappedProductId` first, then `partNumber`. If matched, `rm_items.id` is preserved in-place.
    - **If a product is changed AND `partNumber` changed (or wasn't matched),** `updateDraftRm` **hard-deletes** the old `rm_items` row (when `material_issue_items` count is `0`) and creates a **new UUID**!
    - If a `REJECTED` requisition is re-saved via `POST /api/rm/draft` (`createDraftRm`), **all `rm_items` are hard-deleted and recreated with new UUIDs** ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L505-L508)).
- **Is there a revision/history table?**
  - **Partially:** `rm_item_snapshots` ([rm-item-snapshot.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/entities/rm-item-snapshot.entity.ts)) captures item snapshots on `POST /api/rm/po/:poId/submit` (`submitDraftRmByPo` only — **not** on `submitRm`, `updateRmItem`, `reviewRm`, or `createIssue` substitution). It does **not** snapshot `sales_order_components` header fields (`target_quantity`, `product_name`, `sc_number`, `status`), `part_number`, or `part_name`. Currently **0 rows** in local DB.
  - `audit_logs` ([audit.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/audit/audit.service.ts)) exists, but `ScService` and `RmService` do **not** call `auditService.logEvent(...)` on SC/RM edits.
- **Soft-delete vs hard-delete:**
  - `sales_order_components`, `purchase_orders`, `rm_requests`, and `rm_items` are **hard-deleted** (no `deleted_at` or `is_deleted` column).
  - Only `ecr_material_pending` (`is_deleted`), `merc_indent_pending` (`is_deleted`), and `uploaded_files` (`removed_at`) have soft-delete columns.
- **Does `updated_at` change reliably on every edit (header AND items)?**
  - **NO.**
    1. `sales_order_components.updated_at` only updates when a column on `sales_order_components` itself changes. Editing `rm_items`, `rm_requests`, `purchase_orders`, `customers`, `material_issues`, or `delivery_challans` does **not** update `sales_order_components.updated_at`.
    2. Even in `RmService.updateDraftRm` ([rm.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.service.ts#L728)), `queryRunner.manager.save(sc)` is a no-op in TypeORM if no scalar property on `sc` changed.
    3. `rm_items.updated_at` updates when `rm_items` is modified via TypeORM `save`, **except** if an item is deleted (`DELETE`), no timestamp remains on the SC header.
    4. **Cache staleness bug:** `ScService` caches `GET /api/sc` in memory for **60 seconds** (`CACHE_TTL_MS = 60 * 1000`, [sc.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/sc/sc.service.ts#L20-L21)), and `clearCache()` is only called in `createSc`, `completeSc`, and `closeSc` — **never** in `RmService`, `MaterialIssueService`, `ProductionService`, or `AdditionalRequestService`!

---

## 7. Existing API Surface, Auth & Sanitized Payloads

### 7.1 Authentication, Service Account & Rate Limits

- **Login endpoint:** `POST /api/auth/login` ([auth.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/auth/auth.controller.ts#L87-L115), [login.dto.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/auth/dto/login.dto.ts))
  - Body: `{ "email": string, "password": string }` (email is lowercased and trimmed).
  - Returns: `{ accessToken, refreshToken, user: { userId, id, name, email, role, roles, department, effectiveModules, permissionsMap } }` and sets an `httpOnly` cookie `rm_refresh_token` (`path: '/api/auth'`).
- **Token type & expiry:**
  - Bearer JWT (`Authorization: Bearer <accessToken>`), signed with `JWT_ACCESS_SECRET` or `JWT_SECRET` ([auth.module.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/auth/auth.module.ts#L27-L38)).
  - Access token default expiry: **`15m`** (`JWT_ACCESS_EXPIRES_IN || '15m'`, **note:** `.env.example` lists `JWT_EXPIRATION=7d` which is **not** read by `AuthModule`!).
  - Refresh token (`POST /api/auth/refresh`): opaque 32-byte hex token stored hashed in `refresh_tokens`, rotated on use, default expiry **`7d`** (`JWT_REFRESH_EXPIRES_IN || '7d'`, [auth.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/auth/auth.service.ts#L50-L58)).
- **Service account / `PRODUCTION` role:**
  - `UserRole.PRODUCTION = 'PRODUCTION'` exists in [role.enum.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/auth/enums/role.enum.ts#L5).
  - In the local DB, 2 active `PRODUCTION` users exist (`Production User` and `Suresh Patel`), **not** a dedicated read-only service account.
  - **CRITICAL:** `PRODUCTION` is a **read-write** shop-floor role (can `POST /api/rm/draft`, `PUT /api/rm/po/:poId/draft`, `POST /api/rm/po/:poId/submit`, `POST /api/production/receipt`, `consume`, `return`, `POST /api/sc/:id/complete`, `POST /api/sc/:id/close`, `POST /api/additional-requests`, `POST /api/ecr-issues/:id/issue`, etc.).
  - **How `RolesGuard` works ([roles.guard.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/auth/guards/roles.guard.ts#L59-L147)):**
    1. If the user's `roles` matches `@Roles(...)`, `RolesGuard` immediately grants access (no GET-only restriction!).
    2. Custom module permissions (`VIEW` = GET-only in `roles.guard.ts` L137-144) are **only evaluated when the user's base role is NOT in `@Roles(...)`**!
    3. Therefore, if a service account is given `role = PRODUCTION`, it can call write endpoints on `/api/sc`, `/api/rm`, `/api/production`, etc. To achieve **true GET-only** enforcement without code changes, a new role (e.g. `READ_ONLY` / `PRODUCTION_SYNC`) not listed in `@Roles(...)` combined with `user_module_permissions.access_type = 'VIEW'` would be needed — OR wait: look closely at `RolesGuard.getModuleKeysForPath` ([roles.guard.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/auth/guards/roles.guard.ts#L223-L242)) — `/api/sc`, `/api/rm`, `/api/delivery-challans`, `/api/ecr-issues`, `/api/traceability`, `/api/po` are mapped, **but** note that `GET /api/sc` does **not** return `DRAFT`-filtered vs non-`DRAFT` SCs cleanly, and `GET /api/rm` hides `DRAFT` for non-Designer/non-Admin. Also `/api/customers` is **not** in `getModuleKeysForPath`, so a custom role without `UserRole.PRODUCTION` would be denied `/api/customers` unless added!
- **Rate limits:**
  - Global `ThrottlerGuard` (`APP_GUARD` in [app.module.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/app.module.ts#L102-L108)): `10,000` requests per `60s` (`ttl: 60000`).
  - Stricter per-route override on `POST /api/auth/login`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password` ([auth.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/auth/auth.controller.ts#L87)): **`5` requests per `60s`** (`ttl: 60000`).

### 7.2 Relevant REST Endpoints (Read / GET)

| Method & Path                                 | Auth / Allowed `@Roles`                                                                | Pagination                                                           | Filters & Sort                                                                                                                                                                   | Response Shape Summary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| :-------------------------------------------- | :------------------------------------------------------------------------------------- | :------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/sc`                                 | JWT + `ADMIN`, `DESIGNER`, `STORES`, `PRODUCTION`, `SENIOR_MANAGER`, `GENERAL_MANAGER` | **NONE** (returns full array)                                        | Filters: `poId`, `scNumber` (ILIKE), `status` (exact), `search` (ILIKE on `scNumber`/`productName`/`poNumber`). **No `updatedSince` filter.** Sort: `sc.createdAt DESC` (fixed). | Array of `SalesOrderComponent` with `purchaseOrder` (+ `customer`), `rmRequest` (+ `items`), `rmItems`. Cached 60s in memory! ([sc.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/sc/sc.controller.ts#L45-L61))                                                                                                                                                                                                                                                |
| `GET /api/sc/:id`                             | JWT + same 6 roles                                                                     | N/A                                                                  | UUID `:id`                                                                                                                                                                       | Single `SalesOrderComponent` with `purchaseOrder` (**no `customer`**), `rmRequest.items`, `materialIssues.items.rmItem`, `materialConsumptions.rmItem`, `materialReturns.items.rmItem`, `additionalRequests.items`. **Note:** `GET /api/sc/test/:id` also exists without `@Roles` decorator (only `JwtAuthGuard` + `RolesGuard` with empty roles = any authenticated user!). ([sc.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/sc/sc.controller.ts#L63-L91)) |
| `GET /api/sc/production/grouped`              | JWT + `ADMIN`, `PRODUCTION`, `SENIOR_MANAGER`, `GENERAL_MANAGER`                       | **NONE**                                                             | None. Hardcoded `status IN ('ISSUED','PARTIALLY_ISSUED','IN_PRODUCTION')`. Sort: `sc.createdAt ASC`.                                                                             | Array grouped by PO: `[{ poId, poNumber, customerName, scs: [...] }]`. ([sc.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/sc/sc.controller.ts#L74-L78))                                                                                                                                                                                                                                                                                                       |
| `GET /api/sc/stores/pending-grouped`          | JWT + `ADMIN`, `STORES`, `SENIOR_MANAGER`, `GENERAL_MANAGER` (**not `PRODUCTION`**)    | **NONE**                                                             | Pending Stores SCs                                                                                                                                                               | Grouped by PO ([sc.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/sc/sc.controller.ts#L68-L72))                                                                                                                                                                                                                                                                                                                                                                |
| `GET /api/rm`                                 | JWT + all 6 roles                                                                      | `page` (default `1`), `limit` (default `25`)                         | `scId`, `status`; hides `DRAFT` for non-`ADMIN`/`DESIGNER`. Sort: `rm.createdAt DESC`.                                                                                           | Array of `RmRequest` with `salesOrderComponent`, `items`, `createdBy` (**includes `createdBy` User entity!**). ([rm.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.controller.ts#L133-L152))                                                                                                                                                                                                                                                             |
| `GET /api/rm/:id`                             | JWT + all 6 roles                                                                      | N/A                                                                  | UUID `:id`                                                                                                                                                                       | `RmRequest` with `salesOrderComponent.purchaseOrder`, `items` (+ issues/consumptions/returns), `createdBy`. ([rm.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rm/rm.controller.ts#L154-L165))                                                                                                                                                                                                                                                                |
| `GET /api/po` & `GET /api/po/:id`             | JWT + all 6 roles                                                                      | **NONE**                                                             | None                                                                                                                                                                             | PO(s) with `customer` and `salesOrderComponents`. ([po.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/po/po.controller.ts#L57-L83))                                                                                                                                                                                                                                                                                                                            |
| `GET /api/traceability/sc/:scId/consolidated` | JWT + `STORES`, `PRODUCTION`, `SENIOR_MANAGER`, `ADMIN`, `GENERAL_MANAGER`             | N/A                                                                  | `:scId` (UUID or `scNumber`)                                                                                                                                                     | Full consolidated object (`sc`, `po`, `rmRequests`, `childItems`, `issues`, `receipts`, `consumption`, `returns`, `additionalMaterial`, `inventoryTransactions`, `productionProcesses`, `deliveryChallans`, `dcMovements`, `reworkItems`, `vendors`, `finalRmUsage`, `events`, `reconciliation`). ([traceability.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/traceability/traceability.controller.ts#L97-L109))                                             |
| `GET /api/traceability/rm/lifecycle-summary`  | JWT + same 5 roles                                                                     | `page` (1), `limit` (20, max 100)                                    | `category` (`OPEN`/`COMPLETED`/`CLOSED`), `search`, `startDate`, `endDate` (filters `sc.createdAt`).                                                                             | `{ counts, totals, data, pagination }`. ([traceability.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/traceability/traceability.controller.ts#L39-L51))                                                                                                                                                                                                                                                                                                        |
| `GET /api/material-issues` & `/:id`           | JWT + all 6 roles                                                                      | **NONE**                                                             | `scId`                                                                                                                                                                           | List/detail of `MaterialIssue` with `items.rmItem`, `salesOrderComponent.purchaseOrder`, `receipts.items`. ([material-issue.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/material-issue/material-issue.controller.ts#L30-L54))                                                                                                                                                                                                                               |
| `GET /api/delivery-challans` & `/:id`         | JWT only (no `@Roles` on `findAll`/`findOne`!)                                         | Optional `page` / `offset` (50/page when set; unpaginated otherwise) | `scId`, `processId`, `vendorId`, `type`, `isOverdue`, `status`                                                                                                                   | List/detail of `DeliveryChallan` with `vendor`, `sc`, `items`, `reworkItems`. ([delivery-challan.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/delivery-challan/delivery-challan.controller.ts#L125-L147))                                                                                                                                                                                                                                                    |
| `GET /api/delivery-challans/movements/:scId`  | JWT + all 6 roles                                                                      | **NONE**                                                             | `:scId` UUID                                                                                                                                                                     | `{ scId, summary, movements }`. ([delivery-challan.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/delivery-challan/delivery-challan.controller.ts#L107-L111))                                                                                                                                                                                                                                                                                                  |
| `GET /api/ecr-issues` & `/:id`                | JWT + `STORES`, `PRODUCTION`, `SENIOR_MANAGER`, `GENERAL_MANAGER`, `ADMIN`             | **NONE**                                                             | None (**Side effect: `GET /api/ecr-issues` calls `syncFromEcr()`!**)                                                                                                             | Array/detail of `EcrMaterialPending` (+ `currentStock`, `rmItems`, `allAvailableProducts`). ([ecr-issues.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/ecr-issues/ecr-issues.controller.ts#L39-L76))                                                                                                                                                                                                                                                          |
| `GET /api/products` & `/:id`                  | JWT + all 6 roles                                                                      | `page` (1), `pageSize` (20)                                          | `search`, `isActive`, `parentId` (`familyId`)                                                                                                                                    | `{ data, total, page, pageSize, totalPages }` (cached). ([products.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/master-data/controllers/products.controller.ts#L32-L43))                                                                                                                                                                                                                                                                                     |

### 7.3 Sanitized Real Sample JSON Responses

_(Derived directly from live PostgreSQL `sales_order_components` + joined rows using TypeORM serialization rules; note that PostgreSQL `numeric(12,3)` columns like `targetQuantity` and `quantity` serialize as **strings** via `pg`/TypeORM, while `revisionNumber` is a `number`.)_

#### A. SC List (`GET /api/sc`)

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000101",
    "scNumber": "SC-XXXX-001",
    "poId": "00000000-0000-4000-8000-000000000051",
    "productName": "SAMPLE_MANUFACTURED_COMPONENT",
    "description": null,
    "drawingNumber": null,
    "targetQuantity": "1.000",
    "status": "ACTIVE",
    "completedAt": null,
    "completedById": null,
    "completionRemarks": null,
    "createdAt": "2026-09-22T06:03:05.166Z",
    "updatedAt": "2026-09-22T06:03:05.166Z",
    "purchaseOrder": {
      "id": "00000000-0000-4000-8000-000000000051",
      "poNumber": "PO-XXXX-001",
      "customerId": "00000000-0000-4000-8000-000000000011",
      "externalReference": null,
      "referenceDate": null,
      "remarks": null,
      "createdAt": "2026-09-22T06:03:05.146Z",
      "updatedAt": "2026-09-22T06:03:05.146Z",
      "customer": {
        "id": "00000000-0000-4000-8000-000000000011",
        "name": "CUSTOMER_PLACEHOLDER",
        "code": "CUST-XXX",
        "contactPerson": null,
        "email": null,
        "phone": null,
        "isActive": true,
        "createdAt": "2026-09-22T06:03:05.143Z",
        "updatedAt": "2026-09-22T06:03:05.143Z"
      }
    },
    "rmRequest": {
      "id": "00000000-0000-4000-8000-000000000201",
      "poId": null,
      "scId": "00000000-0000-4000-8000-000000000101",
      "formType": "SC",
      "createdById": "00000000-0000-4000-8000-000000000001",
      "status": "REVIEWED",
      "revisionNumber": 1,
      "submittedAt": null,
      "completedAt": null,
      "reviewedAt": null,
      "reviewedById": null,
      "remarks": null,
      "createdAt": "2026-09-22T06:03:05.168Z",
      "updatedAt": "2026-09-22T06:03:05.168Z",
      "items": [
        {
          "id": "00000000-0000-4000-8000-000000000301",
          "rmFormId": "00000000-0000-4000-8000-000000000201",
          "scId": "00000000-0000-4000-8000-000000000101",
          "material": "SAMPLE_MATERIAL_NAME",
          "materialType": "PIPE",
          "grade": "SS316L",
          "quantity": "100.000",
          "size": "50mm",
          "description": null,
          "originalMaterial": null,
          "originalGrade": null,
          "originalSize": null,
          "originalQuantity": null,
          "length": null,
          "width": null,
          "thickness": null,
          "diameter": null,
          "weight": null,
          "weightUnit": "KG",
          "partNumber": null,
          "partName": null,
          "remarks": null,
          "mappedProductId": "00000000-0000-4000-8000-000000000401",
          "availabilityStatus": null,
          "availableQuantitySnapshot": null,
          "createdAt": "2026-09-22T06:03:05.170Z",
          "updatedAt": "2026-09-22T06:03:05.170Z"
        }
      ]
    },
    "rmItems": [
      {
        "id": "00000000-0000-4000-8000-000000000301",
        "rmFormId": "00000000-0000-4000-8000-000000000201",
        "scId": "00000000-0000-4000-8000-000000000101",
        "material": "SAMPLE_MATERIAL_NAME",
        "materialType": "PIPE",
        "grade": "SS316L",
        "quantity": "100.000",
        "size": "50mm",
        "description": null,
        "originalMaterial": null,
        "originalGrade": null,
        "originalSize": null,
        "originalQuantity": null,
        "length": null,
        "width": null,
        "thickness": null,
        "diameter": null,
        "weight": null,
        "weightUnit": "KG",
        "partNumber": null,
        "partName": null,
        "remarks": null,
        "mappedProductId": "00000000-0000-4000-8000-000000000401",
        "availabilityStatus": null,
        "availableQuantitySnapshot": null,
        "createdAt": "2026-09-22T06:03:05.170Z",
        "updatedAt": "2026-09-22T06:03:05.170Z"
      }
    ]
  }
]
```

#### B. SC Detail (`GET /api/sc/:id`)

```json
{
  "id": "00000000-0000-4000-8000-000000000101",
  "scNumber": "SC-XXXX-001",
  "poId": "00000000-0000-4000-8000-000000000051",
  "productName": "SAMPLE_MANUFACTURED_COMPONENT",
  "description": null,
  "drawingNumber": null,
  "targetQuantity": "1.000",
  "status": "ACTIVE",
  "completedAt": null,
  "completedById": null,
  "completionRemarks": null,
  "createdAt": "2026-09-22T06:03:05.166Z",
  "updatedAt": "2026-09-22T06:03:05.166Z",
  "purchaseOrder": {
    "id": "00000000-0000-4000-8000-000000000051",
    "poNumber": "PO-XXXX-001",
    "customerId": "00000000-0000-4000-8000-000000000011",
    "externalReference": null,
    "referenceDate": null,
    "remarks": null,
    "createdAt": "2026-09-22T06:03:05.146Z",
    "updatedAt": "2026-09-22T06:03:05.146Z"
  },
  "rmRequest": {
    "id": "00000000-0000-4000-8000-000000000201",
    "poId": null,
    "scId": "00000000-0000-4000-8000-000000000101",
    "formType": "SC",
    "createdById": "00000000-0000-4000-8000-000000000001",
    "status": "REVIEWED",
    "revisionNumber": 1,
    "submittedAt": null,
    "completedAt": null,
    "reviewedAt": null,
    "reviewedById": null,
    "remarks": null,
    "createdAt": "2026-09-22T06:03:05.168Z",
    "updatedAt": "2026-09-22T06:03:05.168Z",
    "items": [
      {
        "id": "00000000-0000-4000-8000-000000000301",
        "rmFormId": "00000000-0000-4000-8000-000000000201",
        "scId": "00000000-0000-4000-8000-000000000101",
        "material": "SAMPLE_MATERIAL_NAME",
        "materialType": "PIPE",
        "grade": "SS316L",
        "quantity": "100.000",
        "size": "50mm",
        "description": null,
        "originalMaterial": null,
        "originalGrade": null,
        "originalSize": null,
        "originalQuantity": null,
        "length": null,
        "width": null,
        "thickness": null,
        "diameter": null,
        "weight": null,
        "weightUnit": "KG",
        "partNumber": null,
        "partName": null,
        "remarks": null,
        "mappedProductId": "00000000-0000-4000-8000-000000000401",
        "availabilityStatus": null,
        "availableQuantitySnapshot": null,
        "createdAt": "2026-09-22T06:03:05.170Z",
        "updatedAt": "2026-09-22T06:03:05.170Z"
      }
    ]
  },
  "materialIssues": [],
  "materialConsumptions": [],
  "materialReturns": [],
  "additionalRequests": []
}
```

_(Notice `GET /api/sc/:id` omits `purchaseOrder.customer` and `sc.rmItems`, whereas `GET /api/sc` includes both.)_

---

## 8. Material Issued Status

Material issuance is tracked at three levels (not as a single boolean column on `rm_items`):

1. **SC Header Level:** `sales_order_components.status` (`PARTIALLY_ISSUED`, `ISSUED`, `IN_PRODUCTION`, `ADDITIONAL_REQUEST`, `COMPLETED`, `CLOSED`), updated by `MaterialIssueService.createIssue` ([material-issue.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/material-issue/material-issue.service.ts#L362-L384)).
2. **Issue Header Table:** `material_issues` ([material-issue.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/material-issue/entities/material-issue.entity.ts#L22-L91)) — columns: `id`, `sc_id`, `issue_number`, `issue_type` (`INITIAL_ISSUE` / `ADDITIONAL_ISSUE`), `additional_request_id`, `issued_by_id`, `issue_date`, `remarks`, `created_at`. Set by `STORES` or `ADMIN` via `POST /api/material-issues`.
3. **Issue Item Ledger:** `material_issue_items` ([material-issue-item.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/material-issue/entities/material-issue-item.entity.ts#L13-L64)) — columns: `id`, `material_issue_id`, `rm_item_id`, `quantity_issued` (`numeric(12,3)`), `heat_number`, `batch_number`, `issued_product_id` (`varchar`), `issued_product_name` (`varchar(255)`), `remarks`, `created_at`.
   - Per-item issued qty is derived via `SUM(quantity_issued)` grouped by `rm_item_id` (and optionally filtered by `issue_type = 'INITIAL_ISSUE'`).
   - Also reflected on `stock_transactions` (`transaction_type = 'STORES_ISSUE'`, `reference_type = 'MATERIAL_ISSUE'`).

- **Endpoints exposing this:**
  - `GET /api/material-issues?scId=<uuid>` & `GET /api/material-issues/:id` ([material-issue.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/material-issue/material-issue.controller.ts#L30-L54))
  - `GET /api/sc/:id` (loads `materialIssues.items`)
  - `GET /api/production/accounting/:scId` ([production.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/production/production.controller.ts#L87-L98))
  - `GET /api/traceability/sc/:scId/consolidated` & `GET /api/traceability/sc/:scId/rm-usage` ([traceability.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/traceability/traceability.controller.ts#L97-L127))
  - `GET /api/rm/stores/queue` (computes `totalRequired`, `totalIssued`, `isFullyIssued`, `isPartiallyIssued`, `issuedItems` — note: restricted to `STORES`, `ADMIN`, `GENERAL_MANAGER`, `SENIOR_MANAGER`; `PRODUCTION` is **excluded**).

---

## 9. Vendor DC Details (Delivery Challans)

- **Tables & Key Columns:**
  - `delivery_challans` ([delivery-challan.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/delivery-challan/entities/delivery-challan.entity.ts#L41-L136)):
    - `id` (`uuid`), `challan_number` (`varchar(50)`, unique, e.g. `SDC/2627/0001`), `type` (`PRODUCTION_PROCESS_OUTWARD`, `GENERAL_INVENTORY_OUTWARD`, `SPL_PROCESS`), `vendor_id` (`uuid` FK → `vendors.id`), `sc_id` (`uuid`, nullable), `process_id` (`uuid`, nullable FK → `production_processes.id`), `process_name` (`varchar(255)`, nullable), `dispatch_date` (`timestamptz`), `expected_return_date` (`timestamptz`, nullable), `actual_return_date` (`timestamptz`, nullable), `status` (`OPEN`, `DISPATCHED`, `PARTIALLY_RETURNED`, `RETURNED`, `CLOSED`), `po_number`, `layout_number`, `merc_indent_id`, `merc_indent_number`, `notes`, `remarks`, `created_by_id`, `verified_by_id`, `verification_remarks`, `created_at`, `updated_at`.
  - `vendors` ([vendor.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/vendor/entities/vendor.entity.ts#L15-L51)): `id`, `code`, `name`, `category`, `contact_person`, `email`, `phone`, `address`, `is_active`.
  - `production_processes` ([production-process.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/production-process/entities/production-process.entity.ts#L13-L49)): `id`, `code`, `name`, `sequence_number`, `category`, `allows_outside_vendor`.
  - `delivery_challan_items` ([delivery-challan-item.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/delivery-challan/entities/delivery-challan-item.entity.ts#L28-L152)):
    - `id` (`uuid`), `challan_id` (`uuid`), `sc_id` (`uuid`, nullable), `process_id`, `process_name`, `product_id` (`uuid`, nullable), `part_number` (`varchar(100)`, nullable — **note:** `createType1Challan` overwrites `part_number` with `sc.scNumber` at [delivery-challan.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/delivery-challan/delivery-challan.service.ts#L337)!), `part_name` (`varchar(255)`, nullable), `description`, `batch_number`, `po_part_label`, `is_extra_item`, `merc_item_id`, `quantity_dispatched`, `quantity_returned`, `initial_expected_qty`, `expected_return_qty`, `actual_received_qty`, `qc_pending_qty`, `qc_passed_qty`, `qc_rejected_qty`.
  - `dc_movements` ([dc-movement.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/delivery-challan/entities/dc-movement.entity.ts#L29-L93)): `id`, `challan_id`, `challan_item_id`, `sc_id`, `process_id`, `dispatched_product_id`, `dispatched_qty`, `returned_product_id`, `returned_qty`, `status` (`DISPATCHED`, `PARTIALLY_RETURNED`, `RETURNED`).
- **Is `rm_item_id` present on DC items?**
  - **DOES NOT EXIST** in `delivery_challan_items` or `dc_movements`. Although `DeliveryChallanItemDto` accepts an optional `rmItemId` ([delivery-challan-item.dto.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/delivery-challan/dto/delivery-challan-item.dto.ts#L8-L10)), `createType1Challan` only uses it transiently to look up `RmItem.partName` and does **not** persist `rm_item_id` ([delivery-challan.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/delivery-challan/delivery-challan.service.ts#L341-L385)). References on persisted DC items are `sc_id` + `part_name` + `part_number` (which holds `sc.scNumber`) + optional `product_id`.
- **Exposed GET Endpoints:**
  - `GET /api/delivery-challans?scId=<uuid>&vendorId=<uuid>&status=...&type=...` ([delivery-challan.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/delivery-challan/delivery-challan.controller.ts#L125-L147))
  - `GET /api/delivery-challans/:id` (L191-194)
  - `GET /api/delivery-challans/movements/:scId` (L107-111)
  - `GET /api/delivery-challans/lifecycle-report` (L85-105)
  - `GET /api/traceability/sc/:scId/consolidated` (includes `deliveryChallans`, `dcMovements`, `reworkItems`, `vendors`)

---

## 10. ECR Material Issue Status

- **Table:** `ecr_material_pending` ([ecr-material-pending.entity.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/ecr-issues/entities/ecr-material-pending.entity.ts#L13-L67)):
  - Columns: `id` (`uuid`), `ecr_id` (`varchar`), `report_number` (`varchar`), `type` (`varchar`, e.g. `REWORK`), `sc_number` (`varchar` — string match, **no `sc_id` FK**), `po_number` (`varchar`), `component` (`varchar`), `quantity_affected` (`int`), `status` (`varchar`, default `'PENDING'`; values set in code: `'PENDING'`, `'ISSUED'`, `'CANCELLED'`), `issued_at` (`timestamp`), `issued_by_id` (`uuid`), `stock_transaction_id` (`uuid`), `approved_at` (`timestamp`), `is_deleted` (`boolean`, default `false` — note: migration `1794500000000-AddIsDeletedToEcrMaterialPending.ts` not yet applied to local DB), `created_at` (`timestamp`).
- **How it works ([ecr-issues.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/ecr-issues/ecr-issues.service.ts)):**
  - Ingested via `POST /api/internal/ecr/material-pending` (protected by `x-internal-secret` via `InternalSecretGuard`) or pulled on-demand by `syncFromEcr()` (`POST /api/ecr-issues/sync`, or automatically inside `GET /api/ecr-issues`!) from `ECR_API_URL` or directly from `ECR_DATABASE_URL` (`defect_reports` table).
  - When Stores issues replacement material (`POST /api/ecr-issues/:id/issue`), RM creates a `material_issues` record (`issue_type = 'ADDITIONAL_ISSUE'`), decrements `stock_balances`, logs a `stock_transactions` (`ECR_REWORK_ISSUE`), creates/links an `rm_items` row, updates `ecr_material_pending.status = 'ISSUED'`, and notifies ECR via webhook (with direct ECR DB update fallback).
- **Exposed Endpoints:** `GET /api/ecr-issues` (note: triggers `syncFromEcr()` on every GET!) and `GET /api/ecr-issues/:id` ([ecr-issues.controller.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/ecr-issues/ecr-issues.controller.ts#L39-L76)). **No `scId` filter** exists on `GET /api/ecr-issues`; callers must filter client-side by `scNumber`.

---

## 11. Outbound Communication

RM already performs the following outbound communications:

1. **ECR Webhooks & Direct DB Writes:**
   - `ReworkService.submitToEcr` ([rework.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/rework/rework.service.ts#L92-L108)): `POST ${ECR_API_URL}/api/internal/rm-intake` with `x-internal-secret`.
   - `EcrIssuesService.issue` ([ecr-issues.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/ecr-issues/ecr-issues.service.ts#L818-L873)): `POST ${ECR_API_URL}/api/internal/material-issued`; if HTTP fails, directly executes `UPDATE defect_reports ...` against `ECR_DATABASE_URL`.
   - `EcrIssuesService.syncFromEcr` & `getEcrReportStatus` ([ecr-issues.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/ecr-issues/ecr-issues.service.ts#L116-L143,L321-L375)): outbound HTTP `GET` to `${ECR_API_URL}/api/internal/approved-reports` (and variants) + direct `SELECT` fallback on `ECR_DATABASE_URL`.
2. **MERC Webhooks & Hourly Sync Cron:**
   - `MercIndentService` ([merc-indent.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/merc-indent/merc-indent.service.ts#L1204,L1274-L1469)): `POST ${MERC_API_URL}/api/internal/rm/item-issued`, `POST .../retry-outbox`, and `@Cron('0 * * * *')` polling `${MERC_API_URL}/api/internal/indents/pending`.
3. **Outbound Email Queue & Gmail API Worker:**
   - `EmailWorkerService` ([email-worker.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/email/email-worker.service.ts#L24-L563)) polls `email_jobs` (`5s`–`60s` backoff) and sends via `GmailApiProvider` (`googleapis` OAuth2).
   - `GmailApiProvider` `@Cron('0 */45 * * * *')` proactive OAuth token refresh ([gmail-api.provider.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/email/providers/gmail-api.provider.ts#L96)).
4. **Scheduled Hourly/Daily Sweeps (`@Cron`):**
   - `AlertSweepsService` `@Cron(EVERY_HOUR)` ([alert-sweeps.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/alert-sweeps/alert-sweeps.service.ts#L159))
   - `DeliveryChallanService.checkAndAlertExpectedReturnDates` `@Cron(EVERY_HOUR)` ([delivery-challan.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/delivery-challan/delivery-challan.service.ts#L3802))
   - `ConsumablesService` SLA cron `@Cron(EVERY_HOUR)` ([consumables.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/consumables/consumables.service.ts#L2084))
   - `MslTriggerService` `@Cron(EVERY_HOUR)` ([msl-trigger.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/inventory/msl-trigger.service.ts#L135))
   - `EmailSkipLogService` cleanup `@Cron(EVERY_DAY_AT_MIDNIGHT)` ([email-skip-log.service.ts](file:///c:/Users/Admin/OneDrive/Desktop/rm-workflow-system/backend/src/notifications/email-skip-log.service.ts#L232))
5. **Production App Outbound Calls:** **DOES NOT EXIST.** RM has zero knowledge of Velan Production today.

---

## 12. Volumes (Read-Only Local Database Metrics)

Measured via read-only `SELECT` queries against the local PostgreSQL database (`localhost/rm_workflow_db`). _(Live production/Render database volumes are **unknown** from this workspace.)_

| Metric                                                | Local Dev DB Value                                                                                     |
| :---------------------------------------------------- | :----------------------------------------------------------------------------------------------------- |
| Total SCs (`sales_order_components`)                  | `9` (`ACTIVE`: 5, `IN_PRODUCTION`: 3, `COMPLETED`: 1)                                                  |
| Total POs (`purchase_orders`)                         | `8`                                                                                                    |
| Total Customers (`customers`)                         | `9`                                                                                                    |
| Total RM Requests (`rm_requests`)                     | `5` (`REVIEWED`: 4, `SUBMITTED`: 1)                                                                    |
| Total RM Items (`rm_items`)                           | `5`                                                                                                    |
| Average items per SC                                  | `0.56`                                                                                                 |
| Maximum items per SC                                  | `1` (minimum `0`; 4 SCs have 0 items)                                                                  |
| Duplicate `(sc_id, mapped_product_id)` pairs          | `0`                                                                                                    |
| SCs created / edited per day                          | `9` created on 1 active seed day (`2026-09-21` UTC); steady-state daily rate **unknown** in production |
| RM Item Snapshots (`rm_item_snapshots`)               | `0`                                                                                                    |
| Products (`products`) / Families (`product_families`) | `135` / `23`                                                                                           |
| Material Issues (`material_issues`)                   | `0`                                                                                                    |
| Delivery Challans (`delivery_challans`) / Items       | `1` / `0`                                                                                              |
| ECR Material Pending (`ecr_material_pending`)         | `0`                                                                                                    |

---

## 13. Gap Table for Velan Production Integration

| Production Required Field    | Status                                   | Where / How / Missing Details                                                                                                                                                                                                                                                                                                                                                                                                                            |
| :--------------------------- | :--------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SC ID**                    | **EXISTS**                               | `sales_order_components.id` (`uuid`); exposed as `id` in `GET /api/sc` & `GET /api/sc/:id`.                                                                                                                                                                                                                                                                                                                                                              |
| **SC Number**                | **EXISTS**                               | `sales_order_components.sc_number` (`varchar(100)`, unique per PO); exposed as `scNumber`.                                                                                                                                                                                                                                                                                                                                                               |
| **PO Number**                | **EXISTS**                               | `purchase_orders.po_number` (`varchar(100)`, unique); exposed as `purchaseOrder.poNumber` in `GET /api/sc` & `GET /api/sc/:id`.                                                                                                                                                                                                                                                                                                                          |
| **Customer**                 | **EXISTS**                               | `customers.id`, `name`, `code`; exposed as `purchaseOrder.customer` in `GET /api/sc` (and `GET /api/traceability/sc/:scId/consolidated`), **but omitted in `GET /api/sc/:id`**.                                                                                                                                                                                                                                                                          |
| **Status**                   | **EXISTS**                               | `sales_order_components.status` (`ScStatus` + legacy `'ACTIVE'`); exposed as `status`. (Note: no `CANCELLED` status; no dedicated "Design Approved" status separate from `SUBMITTED`/`STORES_PENDING`.)                                                                                                                                                                                                                                                  |
| **Item ID**                  | **EXISTS** (with caveat)                 | `rm_items.id` (`uuid`); exposed as `rmRequest.items[].id` & `rmItems[].id`. **Caveat:** hard-deleted and recreated with a new UUID if a `REJECTED` RM is recreated via `POST /api/rm/draft`, or if `updateDraftRm` cannot match by `mappedProductId` or `partNumber`.                                                                                                                                                                                    |
| **Product Name (RM Master)** | **EXISTS**                               | `products.name` (linked via `rm_items.mapped_product_id`) and denormalized `rm_items.material`. Note: `GET /api/sc` does not join `products`, so `rmItems[].material` reflects the name at creation/substitution time, not later product renames.                                                                                                                                                                                                        |
| **Part Name**                | **EXISTS**                               | `rm_items.part_name` (`varchar(255)`, nullable); exposed as `partName` (falls back to `remarks` in RM Creation UI; nullable in legacy rows).                                                                                                                                                                                                                                                                                                             |
| **Quantity (Total NOS)**     | **EXISTS**                               | `rm_items.quantity` (`numeric(12,3)`, serialized as string e.g. `"100.000"`). Note: per-unit quantity is **MISSING** (only total is persisted).                                                                                                                                                                                                                                                                                                          |
| **SET Flag (`is_set`)**      | **MISSING**                              | **DOES NOT EXIST** in DB/API. Computed only in React UI (`RmCreationWorkspace.tsx`) and discarded after multiplying `quantity` by `2`. Traceability UI guesses it via substring regex.                                                                                                                                                                                                                                                                   |
| **Total NOS**                | **EXISTS**                               | `rm_items.quantity` stores the pre-multiplied total (when `weight_unit = 'NOS'`). **Caveat:** `weight_unit` is not synced from `products.uom` on `createDraftRm`/`updateDraftRm` (defaults to `'NOS'`).                                                                                                                                                                                                                                                  |
| **Extension Flag**           | **MISSING**                              | **DOES NOT EXIST** anywhere in DB, backend, or frontend logic.                                                                                                                                                                                                                                                                                                                                                                                           |
| **Updated At / Version**     | **DERIVABLE** (unreliable) / **MISSING** | `sales_order_components.updated_at` exists, **but does not update when `rm_items`, `rm_requests`, `material_issues`, or `delivery_challans` change**, and `GET /api/sc` has a 60s stale cache + no `updatedSince` filter. `sc.version` is **MISSING**; `rm_requests.revision_number` is always `1` (never incremented). `MAX(sc.updated_at, rm.updated_at, MAX(rm_items.updated_at))` is derivable from `GET /api/sc` only after fixing cache/deletions. |
| **Material Issued Status**   | **DERIVABLE**                            | From `sales_order_components.status` + `material_issues` + `material_issue_items` (`SUM(quantity_issued)` per `rm_item_id`), exposed via `GET /api/sc/:id`, `GET /api/material-issues?scId=`, or `GET /api/traceability/sc/:scId/consolidated`.                                                                                                                                                                                                          |
| **DC Details**               | **EXISTS** (without `rm_item_id`)        | `delivery_challans`, `delivery_challan_items`, `dc_movements` exposed via `GET /api/delivery-challans?scId=`, `GET /api/delivery-challans/movements/:scId`, and `GET /api/traceability/sc/:scId/consolidated`. **Gap:** `rm_item_id` is **MISSING** on DC items (`part_number` stores `scNumber`, and items link only via `sc_id` + `part_name` + optional `product_id`).                                                                                |
| **ECR Material Status**      | **EXISTS** (with caveat)                 | `ecr_material_pending` exposed via `GET /api/ecr-issues`. **Caveats:** linked by `sc_number` string only (no `sc_id` FK), no `scId` query filter, and calling `GET /api/ecr-issues` triggers an external `syncFromEcr()` call!                                                                                                                                                                                                                           |

---

## 14. Open Questions for Po

### Q1. How should `SET (×2)` and `qty_per_unit` be stored and exposed?

- **Choice A — Persist `is_set` (`boolean`) and `qty_per_unit` (`numeric(12,3)`) on `rm_items`, keep `quantity` as computed Total NOS:**
  - _Consequence:_ Requires a DB migration + updating `DraftRmItemDto` and `RmService` (`createDraftRm`/`updateDraftRm`) to compute `total_nos = qty_per_unit * (is_set ? 2 : 1) * target_quantity` server-side. Fixes the existing draft-reload bug in `RmCreationWorkspace.tsx` too. Historical rows need backfill (`is_set = false` or manual review).
- **Choice B — Expose a `multiplier` / `uom` field only on `products` or `product_families`:**
  - _Consequence:_ Breaks when the same raw material product (e.g., round bar) is used once as a single piece and once as a SET pair (`isSet` in RM today is per SC line item, not per RM raw-material product).
- **Choice C — Keep SET purely in frontend and send only Total NOS (`rm_items.quantity`) to Production:**
  - _Consequence:_ Velan Production cannot tell whether `100 NOS` for `targetQuantity = 50` means `2 per unit` or `1 SET (×2) per unit`, and cannot distinguish halves/sets in scheduling.
- **Recommendation:** **Choice A** — store `is_set` (`boolean`, default `false`) and `qty_per_unit` (`numeric(12,3)`) on `rm_items`, and compute `quantity` (Total NOS) authoritatively in the backend.

### Q2. Does Velan Production need an explicit `is_extension` / extension-product indicator in RM?

- **Choice A — Add `is_extension` (`boolean`, default `false`) or `product_kind` enum on `rm_items` (or `products`):**
  - _Consequence:_ Requires Designer input in `RmCreationWorkspace.tsx` (or product master classification) and a migration, but gives Production an unambiguous, queryable flag.
- **Choice B — Derive in Production from `part_name` / `productName` naming conventions (e.g., containing `EXTENSION`):**
  - _Consequence:_ Fragile to typos/abbreviations; currently zero products in local DB follow a guaranteed convention.
- **Choice C — Omit from RM; classify inside Velan Production:**
  - _Consequence:_ Zero RM changes, but Production operators must manually tag extension items after import.
- **Recommendation:** **Choice A** (on `rm_items` or `products` depending on whether extension is a property of the manufactured part or the RM item) if Production schedules/routes extension parts differently; otherwise **Choice C**.

### Q3. How should RM guarantee stable `rm_items.id` across edits and rejections?

- **Choice A — Update `rm_items` in-place on `REJECTED` → `DRAFT` reset (stop wiping `rm_items` in `createDraftRm` L507) and match by `id` in `DraftRmItemDto`:**
  - _Consequence:_ Preserves `rm_items.id` across edits, product swaps, and rejections; prevents orphaned foreign keys and broken sync references in Velan Production.
- **Choice B — Keep current matching (`mappedProductId` / `partNumber`) and require Production to reconcile deletions + new UUIDs:**
  - _Consequence:_ Product swaps or `REJECTED` re-creations generate new `rm_items.id` values, risking duplicate or orphaned production work orders in Velan Production.
- **Recommendation:** **Choice A** — pass optional `id` in `DraftRmItemDto` and preserve `rm_items.id` on `REJECTED` re-edits (only deleting rows explicitly removed by the user when unissued).

### Q4. How should RM expose incremental polling (`updatedSince`), revisions, and bypass the 60s stale cache?

- **Choice A — Add a dedicated read-only integration endpoint (e.g., `GET /api/integration/sc` with `updatedSince`, pagination, `version`/`effectiveUpdatedAt`, `customer`, `rmItems`, `materialIssued`, `isSet`) + DB trigger/update to bump `sales_order_components.updated_at` and `version` whenever `sc` or `rm_items`/`rm_requests` change:**
  - _Consequence:_ Cleanest, single-round-trip contract for Production polling; avoids the 60s `ScService` cache bug, avoids `GET /api/sc` returning unbounded arrays, and includes `customer` + `rmItems` + computed `materialIssued` in one place.
- **Choice B — Patch existing `GET /api/sc` and `GET /api/sc/:id` (fix `clearCache()`, add `updatedSince` & `limit`/`offset`, include `customer` in `findOne`, increment `rm_requests.revision_number`):**
  - _Consequence:_ Smaller initial footprint, but couples Production's polling contract to UI endpoints that lack explicit versioning and return nested entities shaped for RM's frontend.
- **Choice C — Keep existing `GET /api/sc` and poll full list every interval:**
  - _Consequence:_ Up to 60s stale reads after RM/Issue changes, no `updated_at` bump on item-only edits, and unbounded payload growth as SCs accumulate.
- **Recommendation:** **Choice A** (dedicated paginated `GET /api/integration/sc` + `updatedSince` + bumped `sc.updated_at`/revision).

### Q5. How should the read-only service account for Velan Production be authenticated & authorized?

- **Choice A — Add a dedicated `PRODUCTION_SYNC` (or `READ_ONLY_INTEGRATION`) role + service user (login via `/api/auth/login` or long-lived API key/JWT), allowed ONLY on `GET` endpoints:**
  - _Consequence:_ Strictly enforces GET-only least privilege; prevents Production's token from mutating RM data.
- **Choice B — Create a user with a custom role not in `@Roles(...)` and grant `VIEW` in `user_module_permissions`:**
  - _Consequence:_ Uses existing `RolesGuard` `VIEW` logic (`roles.guard.ts` L137-144) without code changes for most routes, **except** `RolesGuard.getModuleKeysForPath` currently lacks `/api/customers` and `GET /api/sc/production/grouped` only checks `@Roles(...)` if matched, plus `GET /api/ecr-issues` triggers a write-like `syncFromEcr()` side effect.
- **Choice C — Use an existing `PRODUCTION` role user:**
  - _Consequence:_ **Not read-only** — `UserRole.PRODUCTION` has write permissions (`POST /api/rm/draft`, `POST /api/production/*`, `POST /api/sc/:id/complete`, etc.).
- **Recommendation:** **Choice A** (dedicated read-only role/service account + exclude `syncFromEcr()` side effects from read-only polling).

### Q6. Should `delivery_challan_items` persist `rm_item_id` and stop overwriting `part_number` with `scNumber`?

- **Choice A — Add nullable `rm_item_id` FK column to `delivery_challan_items` (persist it in `createType1Challan`) and preserve `RmItem.partNumber` (`PRD 001`) instead of overwriting `part_number` with `sc.scNumber`:**
  - _Consequence:_ Gives Velan Production exact item-level DC tracking (`rm_item_id` → DC dispatched/returned/QC qty) instead of ambiguous matching by `sc_id + part_name`.
- **Choice B — Keep `delivery_challan_items` as-is and have Production match DCs by `(sc_id, part_name)` or `product_id`:**
  - _Consequence:_ Breaks if `part_name` is edited or omitted, or if two items share a name/product.
- **Recommendation:** **Choice A** (add `rm_item_id` to `delivery_challan_items`; keep `scNumber` in `sc` relation rather than `part_number`).

### Q7. Which `ScStatus` values should Velan Production treat as "ready to import / schedule"?

- **Choice A — Import from `SUBMITTED` onward (`SUBMITTED`, `STORES_PENDING`, `PARTIALLY_ISSUED`, `ISSUED`, `IN_PRODUCTION`, `ADDITIONAL_REQUEST`, `COMPLETED`, `CLOSED`, plus legacy `ACTIVE`), excluding `DRAFT` and `REJECTED`:**
  - _Consequence:_ Production sees upcoming orders as soon as Design submits the BOM, and tracks material-issue progress (`STORES_PENDING` → `ISSUED`) live.
- **Choice B — Import only once material is issued (`PARTIALLY_ISSUED`, `ISSUED`, `IN_PRODUCTION`):**
  - _Consequence:_ Production cannot plan capacity or pre-schedule jobs while Stores is reviewing or procuring stock.
- **Recommendation:** **Choice A** — allow Production to read from `SUBMITTED` onward (filtering out `DRAFT` and `REJECTED`) and expose `status` clearly so Production distinguishes BOM-submitted from material-issued.
