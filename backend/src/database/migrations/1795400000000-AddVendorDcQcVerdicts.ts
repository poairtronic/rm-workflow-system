import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVendorDcQcVerdicts1795400000000 implements MigrationInterface {
  name = 'AddVendorDcQcVerdicts1795400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "vendor_dc_qc_verdicts" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "verdict_id" uuid NOT NULL,
        "request_id" uuid NOT NULL,
        "challan_id" uuid NULL,
        "challan_item_id" uuid NULL,
        "passed_qty" numeric(12,3) NOT NULL,
        "rejected_qty" numeric(12,3) NOT NULL,
        "remarks" text NULL,
        "result_qc_pending_qty" numeric(12,3) NOT NULL,
        "result_qc_passed_qty" numeric(12,3) NOT NULL,
        "result_qc_rejected_qty" numeric(12,3) NOT NULL,
        "result_dc_status" varchar(30) NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_vendor_dc_qc_verdicts" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_vendor_dc_qc_verdicts_verdict_id" UNIQUE ("verdict_id"),
        CONSTRAINT "CHK_vendor_dc_qc_verdicts_passed_qty" CHECK ("passed_qty" >= 0),
        CONSTRAINT "CHK_vendor_dc_qc_verdicts_rejected_qty" CHECK ("rejected_qty" >= 0),
        CONSTRAINT "CHK_vendor_dc_qc_verdicts_total_positive" CHECK ("passed_qty" + "rejected_qty" > 0),
        CONSTRAINT "FK_vendor_dc_qc_verdicts_request_id" FOREIGN KEY ("request_id") REFERENCES "vendor_dc_requests"("request_id") ON DELETE RESTRICT,
        CONSTRAINT "FK_vendor_dc_qc_verdicts_challan_id" FOREIGN KEY ("challan_id") REFERENCES "delivery_challans"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_vendor_dc_qc_verdicts_challan_item_id" FOREIGN KEY ("challan_item_id") REFERENCES "delivery_challan_items"("id") ON DELETE SET NULL
      )
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_vendor_dc_qc_verdicts_request_id" ON "vendor_dc_qc_verdicts" ("request_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_vendor_dc_qc_verdicts_request_id"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "vendor_dc_qc_verdicts"`);
  }
}
