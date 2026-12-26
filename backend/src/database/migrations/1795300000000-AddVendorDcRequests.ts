import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVendorDcRequests1795300000000 implements MigrationInterface {
  name = 'AddVendorDcRequests1795300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "vendor_dc_requests" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "request_id" uuid NOT NULL,
        "status" varchar(24) NOT NULL DEFAULT 'PENDING',
        "verification_mode" varchar(16) NOT NULL DEFAULT 'SINGLE',
        "vendor_id" uuid NOT NULL,
        "rm_sc_id" uuid NULL,
        "sc_number" varchar(100) NOT NULL,
        "po_number" varchar(100) NULL,
        "product_name" varchar(255) NOT NULL,
        "operation_name" varchar(255) NOT NULL,
        "quantity" numeric(12,3) NOT NULL,
        "notes" text NULL,
        "dc_id" uuid NULL,
        "dc_item_id" uuid NULL,
        "dc_number" varchar(50) NULL,
        "dc_raised_at" timestamptz NULL,
        "cancelled_at" timestamptz NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_vendor_dc_requests" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_vendor_dc_requests_request_id" UNIQUE ("request_id"),
        CONSTRAINT "CHK_vendor_dc_requests_status" CHECK ("status" IN ('PENDING', 'DC_RAISED', 'CANCELLED')),
        CONSTRAINT "CHK_vendor_dc_requests_verification_mode" CHECK ("verification_mode" IN ('SINGLE', 'DUAL')),
        CONSTRAINT "CHK_vendor_dc_requests_quantity" CHECK ("quantity" > 0),
        CONSTRAINT "FK_vendor_dc_requests_vendor_id" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_vendor_dc_requests_rm_sc_id" FOREIGN KEY ("rm_sc_id") REFERENCES "sales_order_components"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_vendor_dc_requests_dc_id" FOREIGN KEY ("dc_id") REFERENCES "delivery_challans"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_vendor_dc_requests_dc_item_id" FOREIGN KEY ("dc_item_id") REFERENCES "delivery_challan_items"("id") ON DELETE SET NULL
      )
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_vendor_dc_requests_status" ON "vendor_dc_requests" ("status")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_vendor_dc_requests_vendor_id" ON "vendor_dc_requests" ("vendor_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_vendor_dc_requests_dc_id" ON "vendor_dc_requests" ("dc_id") WHERE "dc_id" IS NOT NULL`,
    );

    await queryRunner.query(
      `ALTER TABLE "delivery_challan_items" ADD COLUMN IF NOT EXISTS "request_id" uuid NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_dci_request_id" ON "delivery_challan_items" ("request_id") WHERE "request_id" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_dci_request_id"`);
    await queryRunner.query(
      `ALTER TABLE "delivery_challan_items" DROP COLUMN IF EXISTS "request_id"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "vendor_dc_requests"`);
  }
}
