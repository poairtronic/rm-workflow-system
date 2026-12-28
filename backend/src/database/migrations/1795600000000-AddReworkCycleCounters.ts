import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReworkCycleCounters1795600000000 implements MigrationInterface {
  name = 'AddReworkCycleCounters1795600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "dc_rework_items"
        ADD COLUMN IF NOT EXISTS "cycle_returned_qty" numeric(12,3) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "cycle_qc_pending_qty" numeric(12,3) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "cycle_qc_passed_qty" numeric(12,3) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "cycle_qc_rejected_qty" numeric(12,3) NOT NULL DEFAULT 0
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "dc_rework_items"
        DROP COLUMN IF EXISTS "cycle_qc_rejected_qty",
        DROP COLUMN IF EXISTS "cycle_qc_passed_qty",
        DROP COLUMN IF EXISTS "cycle_qc_pending_qty",
        DROP COLUMN IF EXISTS "cycle_returned_qty"
    `);
  }
}
