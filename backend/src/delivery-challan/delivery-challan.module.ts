import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DeliveryChallan } from './entities/delivery-challan.entity.js';
import { DeliveryChallanItem } from './entities/delivery-challan-item.entity.js';
import { DcMovement } from './entities/dc-movement.entity.js';
import { DcQcInspection } from './entities/dc-qc-inspection.entity.js';
import { DcReworkItem } from './entities/dc-rework-item.entity.js';
import { VendorDcRequest } from './entities/vendor-dc-request.entity.js';
import { VendorDcQcVerdict } from './entities/vendor-dc-qc-verdict.entity.js';
import { DeliveryChallanController } from './delivery-challan.controller.js';
import { VendorDcRequestUiController } from './vendor-dc-request-ui.controller.js';
import { SalesOrderComponent } from '../sc/entities/sc.entity.js';
import { DeliveryChallanService } from './delivery-challan.service.js';
import { AuthModule } from '../auth/auth.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { EmailModule } from '../email/email.module.js';
import { UploadedFile } from '../files/entities/uploaded-file.entity.js';
import { Attachment } from '../attachments/entities/attachment.entity.js';
import { PdfGeneratorService } from '../reports/pdf/pdf-generator.service.js';
import { FilesModule } from '../files/files.module.js';
import { MercIndentPending } from '../merc-indent/entities/merc-indent-pending.entity.js';
import { MercIndentLineItem } from '../merc-indent/entities/merc-indent-line-item.entity.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      DeliveryChallan,
      DeliveryChallanItem,
      DcMovement,
      DcQcInspection,
      DcReworkItem,
      VendorDcRequest,
      VendorDcQcVerdict,
      SalesOrderComponent,
      UploadedFile,
      Attachment,
      MercIndentPending,
      MercIndentLineItem,
    ]),
    AuthModule,
    NotificationsModule,
    forwardRef(() => EmailModule),
    FilesModule,
  ],
  controllers: [DeliveryChallanController, VendorDcRequestUiController],
  providers: [DeliveryChallanService, PdfGeneratorService],
  exports: [DeliveryChallanService],
})
export class DeliveryChallanModule {}
