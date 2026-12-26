import 'dotenv/config';
import dns from 'node:dns';

try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch {
  // Use default OS DNS servers if setServers is restricted
}

const originalLookup = dns.lookup;
(dns as any).lookup = (hostname: string, options: any, callback: any) => {
  let cb = callback;
  let opts = options;
  if (typeof options === 'function') {
    cb = options;
    opts = {};
  }
  if (hostname && hostname.includes('neon.tech')) {
    const forcedOpts = typeof opts === 'object' && opts !== null ? { ...opts, family: 4 } : { family: 4 };
    return originalLookup(hostname, forcedOpts, cb);
  }
  return originalLookup(hostname, opts, cb);
};

import { DataSource } from 'typeorm';
import { Role } from '../roles/entities/role.entity.js';
import { User } from '../users/entities/user.entity.js';
import { Customer } from '../customers/entities/customer.entity.js';
import { PurchaseOrder } from '../po/entities/po.entity.js';
import { SalesOrderComponent } from '../sc/entities/sc.entity.js';
import { RmRequest } from '../rm/entities/rm-request.entity.js';
import { RmItem } from '../rm/entities/rm-item.entity.js';
import { RmFormSc } from '../rm/entities/rm-form-sc.entity.js';
import { RmItemSnapshot } from '../rm/entities/rm-item-snapshot.entity.js';
import { MaterialIssue } from '../material-issue/entities/material-issue.entity.js';
import { MaterialIssueItem } from '../material-issue/entities/material-issue-item.entity.js';
import { MaterialReceipt } from '../production/entities/production-receipt.entity.js';
import { MaterialReceiptItem } from '../production/entities/material-receipt-item.entity.js';
import { MaterialConsumption } from '../production/entities/material-consumption.entity.js';
import { MaterialReturn } from '../production/entities/material-return.entity.js';
import { MaterialReturnItem } from '../production/entities/material-return-item.entity.js';
import { AdditionalMaterialRequest } from '../additional-request/entities/additional-request.entity.js';
import { AdditionalMaterialRequestItem } from '../additional-request/entities/additional-request-item.entity.js';
import { Notification } from '../notifications/entities/notification.entity.js';
import { AuditLog } from '../audit/entities/audit-log.entity.js';
import { InventoryItem } from '../inventory/entities/inventory-item.entity.js';
import { ProductCategory } from '../inventory/entities/product-category.entity.js';
import { ProductFamily } from '../inventory/entities/product-family.entity.js';
import { Product } from '../inventory/entities/product.entity.js';
import { Warehouse } from '../inventory/entities/warehouse.entity.js';
import { WarehouseLocation } from '../inventory/entities/warehouse-location.entity.js';
import { Rack } from '../inventory/entities/rack.entity.js';
import { Bin } from '../inventory/entities/bin.entity.js';
import { StockBalance } from '../inventory/entities/stock-balance.entity.js';
import { StockTransaction } from '../inventory/entities/stock-transaction.entity.js';
import { UploadedFile } from '../files/entities/uploaded-file.entity.js';
import { Attachment } from '../attachments/entities/attachment.entity.js';
import { EmailJob } from '../email/entities/email-job.entity.js';
import { EmailLog } from '../email/entities/email-log.entity.js';
import { SystemSetting } from '../notifications/entities/system-setting.entity.js';
import { UserNotificationPreference } from '../notifications/entities/user-notification-preference.entity.js';
import { GeneralIssue } from '../general-issue/entities/general-issue.entity.js';
import { GeneralIssueItem } from '../general-issue/entities/general-issue-item.entity.js';
import { MslAlert } from '../inventory/entities/msl-alert.entity.js';
import { ProductionProcess } from '../production-process/entities/production-process.entity.js';
import { Vendor } from '../vendor/entities/vendor.entity.js';
import { VendorProcessCapability } from '../vendor/entities/vendor-process-capability.entity.js';
import { VendorSla } from '../vendor/entities/vendor-sla.entity.js';
import { VendorSlaOverride } from '../vendor/entities/vendor-sla-override.entity.js';
import { DeliveryChallan } from '../delivery-challan/entities/delivery-challan.entity.js';
import { DeliveryChallanItem } from '../delivery-challan/entities/delivery-challan-item.entity.js';
import { DcMovement } from '../delivery-challan/entities/dc-movement.entity.js';
import { DcQcInspection } from '../delivery-challan/entities/dc-qc-inspection.entity.js';
import { DcReworkItem } from '../delivery-challan/entities/dc-rework-item.entity.js';
import { VendorDcRequest } from '../delivery-challan/entities/vendor-dc-request.entity.js';
import { VendorDcQcVerdict } from '../delivery-challan/entities/vendor-dc-qc-verdict.entity.js';
import { SystemModule } from '../permissions/entities/system-module.entity.js';
import { RoleModulePermission } from '../permissions/entities/role-module-permission.entity.js';
import { UserModulePermission } from '../permissions/entities/user-module-permission.entity.js';
import { RefreshToken } from '../auth/entities/refresh-token.entity.js';
import { PasswordResetToken } from '../auth/entities/password-reset-token.entity.js';
import { ConsumableRequest } from '../consumables/entities/consumable-request.entity.js';
import { ConsumableRequestItem } from '../consumables/entities/consumable-request-item.entity.js';
import { ConsumableLineAttachment } from '../consumables/entities/consumable-line-attachment.entity.js';
import { MercIndentPending } from '../merc-indent/entities/merc-indent-pending.entity.js';
import { MercIndentLineItem } from '../merc-indent/entities/merc-indent-line-item.entity.js';
import { EcrMaterialPending } from '../ecr-issues/entities/ecr-material-pending.entity.js';
import { NotificationEvent } from '../notifications/entities/notification-event.entity.js';
import { RoleEmailSetting } from '../notifications/entities/role-email-setting.entity.js';
import { UserEmailOverride } from '../notifications/entities/user-email-override.entity.js';
import { EmailSettingAudit } from '../notifications/entities/email-setting-audit.entity.js';
import { EmailAlertWatch } from '../alert-sweeps/entities/email-alert-watch.entity.js';
import { EmailSkipLog } from '../notifications/entities/email-skip-log.entity.js';
import { AlertNotificationState } from '../email/entities/alert-notification-state.entity.js';
import { DigestShadowLog } from '../email/entities/digest-shadow-log.entity.js';
export const ALL_ENTITIES = [
  Role,
  User,
  RefreshToken,
  PasswordResetToken,
  SystemModule,
  RoleModulePermission,
  UserModulePermission,
  Customer,
  PurchaseOrder,
  SalesOrderComponent,
  RmRequest,
  RmItem,
  RmFormSc,
  RmItemSnapshot,
  MaterialIssue,
  MaterialIssueItem,
  MaterialReceipt,
  MaterialReceiptItem,
  MaterialConsumption,
  MaterialReturn,
  MaterialReturnItem,
  AdditionalMaterialRequest,
  AdditionalMaterialRequestItem,
  Notification,
  AuditLog,
  InventoryItem,
  ProductCategory,
  ProductFamily,
  Product,
  Warehouse,
  WarehouseLocation,
  Rack,
  Bin,
  StockBalance,
  StockTransaction,
  UploadedFile,
  Attachment,
  EmailJob,
  EmailLog,
  SystemSetting,
  UserNotificationPreference,
  GeneralIssue,
  GeneralIssueItem,
  MslAlert,
  ProductionProcess,
  Vendor,
  VendorProcessCapability,
  VendorSla,
  VendorSlaOverride,
  DeliveryChallan,
  DeliveryChallanItem,
  DcMovement,
  DcQcInspection,
  DcReworkItem,
  VendorDcRequest,
  VendorDcQcVerdict,
  ConsumableRequest,
  ConsumableRequestItem,
  ConsumableLineAttachment,
  MercIndentPending,
  MercIndentLineItem,
  EcrMaterialPending,
  NotificationEvent,
  RoleEmailSetting,
  UserEmailOverride,
  EmailSettingAudit,
  EmailAlertWatch,
  EmailSkipLog,
  AlertNotificationState,
  DigestShadowLog,
];

const dbUrl =
  process.env.DATABASE_URL_DIRECT ||
  process.env.DATABASE_URL ||
  'postgresql://postgres:postgres@localhost:5432/rm_workflow_db';
const isSsl =
  dbUrl.includes('sslmode=require') || process.env.NODE_ENV === 'production';

export const AppDataSource = new DataSource({
  type: 'postgres',
  url: dbUrl,
  entities: ALL_ENTITIES,
  migrations: [
    'src/database/migrations/*.ts',
    'database/migrations/*.ts',
  ],
  synchronize: process.env.TYPEORM_SYNC === 'false' ? false : !(process.env.NODE_ENV === "production") && (dbUrl.includes("localhost") || dbUrl.includes("127.0.0.1")),
  ssl: isSsl ? { rejectUnauthorized: false } : false,
});
