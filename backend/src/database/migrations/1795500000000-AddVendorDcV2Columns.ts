import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVendorDcV2Columns1795500000000 implements MigrationInterface {
  name = 'AddVendorDcV2Columns1795500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. vendor_dc_requests: additive qc_mode and BOTH-mode rmVerdictRecord columns
    await queryRunner.query(`
      ALTER TABLE "vendor_dc_requests"
        ADD COLUMN IF NOT EXISTS "qc_mode" varchar(16) NULL,
        ADD COLUMN IF NOT EXISTS "rm_verdict_passed_qty" numeric(12,3) NULL,
        ADD COLUMN IF NOT EXISTS "rm_verdict_rejected_qty" numeric(12,3) NULL,
        ADD COLUMN IF NOT EXISTS "rm_verdict_remarks" text NULL,
        ADD COLUMN IF NOT EXISTS "rm_verdict_recorded_at" timestamptz NULL
    `);

    // 2. dc_rework_items: exact source line link + hidden request/reworkRef links
    await queryRunner.query(`
      ALTER TABLE "dc_rework_items"
        ADD COLUMN IF NOT EXISTS "source_dc_item_id" uuid NULL,
        ADD COLUMN IF NOT EXISTS "request_id" uuid NULL,
        ADD COLUMN IF NOT EXISTS "rework_ref" uuid NULL,
        ADD COLUMN IF NOT EXISTS "parent_rework_ref" uuid NULL
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'FK_dc_rework_items_source_dc_item_id'
        ) THEN
          ALTER TABLE "dc_rework_items"
            ADD CONSTRAINT "FK_dc_rework_items_source_dc_item_id"
            FOREIGN KEY ("source_dc_item_id") REFERENCES "delivery_challan_items"("id") ON DELETE SET NULL;
        END IF;
      END $$;
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_dc_rework_items_source_dc_item_id" ON "dc_rework_items" ("source_dc_item_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_dc_rework_items_request_id" ON "dc_rework_items" ("request_id") WHERE "request_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_dc_rework_items_rework_ref" ON "dc_rework_items" ("rework_ref") WHERE "rework_ref" IS NOT NULL`,
    );

    // 3. vendor_dc_qc_verdicts: optional V2 verdict metadata columns
    await queryRunner.query(`
      ALTER TABLE "vendor_dc_qc_verdicts"
        ADD COLUMN IF NOT EXISTS "qc_mode" varchar(16) NULL,
        ADD COLUMN IF NOT EXISTS "is_final" boolean NULL,
        ADD COLUMN IF NOT EXISTS "rework_ref" uuid NULL,
        ADD COLUMN IF NOT EXISTS "parent_rework_ref" uuid NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "vendor_dc_qc_verdicts"
        DROP COLUMN IF EXISTS "parent_rework_ref",
        DROP COLUMN IF EXISTS "rework_ref",
        DROP COLUMN IF EXISTS "is_final",
        DROP COLUMN IF EXISTS "qc_mode"
    `);

    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_dc_rework_items_rework_ref"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_dc_rework_items_request_id"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_dc_rework_items_source_dc_item_id"`);
    await queryRunner.query(`ALTER TABLE "dc_rework_items" DROP CONSTRAINT IF EXISTS "FK_dc_rework_items_source_dc_item_id"`);
    await queryRunner.query(`
      ALTER TABLE "dc_rework_items"
        DROP COLUMN IF EXISTS "parent_rework_ref",
        DROP COLUMN IF EXISTS "rework_ref",
        DROP COLUMN IF EXISTS "request_id",
        DROP COLUMN IF EXISTS "source_dc_item_id"
    `);

    await queryRunner.query(`
      ALTER TABLE "vendor_dc_requests"
        DROP COLUMN IF EXISTS "rm_verdict_recorded_at",
        DROP COLUMN IF EXISTS "rm_verdict_remarks",
        DROP COLUMN IF EXISTS "rm_verdict_rejected_qty",
        DROP COLUMN IF EXISTS "rm_verdict_passed_qty",
        DROP COLUMN IF EXISTS "qc_mode"
    `);
  }
}
