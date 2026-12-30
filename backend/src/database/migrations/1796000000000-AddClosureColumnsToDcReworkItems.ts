import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddClosureColumnsToDcReworkItems1796000000000
  implements MigrationInterface
{
  name = 'AddClosureColumnsToDcReworkItems1796000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "dc_rework_items"
        ADD COLUMN IF NOT EXISTS "closure_reason" text NULL,
        ADD COLUMN IF NOT EXISTS "closed_at" timestamptz NULL,
        ADD COLUMN IF NOT EXISTS "closed_by_id" uuid NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "dc_rework_items"
        DROP COLUMN IF EXISTS "closed_by_id",
        DROP COLUMN IF EXISTS "closed_at",
        DROP COLUMN IF EXISTS "closure_reason"
    `);
  }
}
