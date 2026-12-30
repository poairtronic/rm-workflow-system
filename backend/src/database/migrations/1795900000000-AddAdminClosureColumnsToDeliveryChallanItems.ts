import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAdminClosureColumnsToDeliveryChallanItems1795900000000
  implements MigrationInterface
{
  name = 'AddAdminClosureColumnsToDeliveryChallanItems1795900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "delivery_challan_items"
        ADD COLUMN IF NOT EXISTS "admin_closed" boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS "admin_closed_qty" numeric(12,3) NULL,
        ADD COLUMN IF NOT EXISTS "admin_closed_at" timestamptz NULL,
        ADD COLUMN IF NOT EXISTS "admin_closed_by" uuid NULL,
        ADD COLUMN IF NOT EXISTS "admin_close_reason" text NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "delivery_challan_items"
        DROP COLUMN IF EXISTS "admin_close_reason",
        DROP COLUMN IF EXISTS "admin_closed_by",
        DROP COLUMN IF EXISTS "admin_closed_at",
        DROP COLUMN IF EXISTS "admin_closed_qty",
        DROP COLUMN IF EXISTS "admin_closed"
    `);
  }
}
