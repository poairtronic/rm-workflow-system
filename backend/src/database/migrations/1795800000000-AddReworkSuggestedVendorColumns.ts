import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReworkSuggestedVendorColumns1795800000000 implements MigrationInterface {
  name = 'AddReworkSuggestedVendorColumns1795800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "dc_rework_items"
        ADD COLUMN IF NOT EXISTS "suggested_vendor_id" uuid NULL,
        ADD COLUMN IF NOT EXISTS "suggested_vendor_name" varchar(255) NULL
    `);

    await queryRunner.query(`
      ALTER TABLE "vendor_dc_qc_verdicts"
        ADD COLUMN IF NOT EXISTS "action" varchar(24) NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "vendor_dc_qc_verdicts"
        DROP COLUMN IF EXISTS "action"
    `);

    await queryRunner.query(`
      ALTER TABLE "dc_rework_items"
        DROP COLUMN IF EXISTS "suggested_vendor_name",
        DROP COLUMN IF EXISTS "suggested_vendor_id"
    `);
  }
}
