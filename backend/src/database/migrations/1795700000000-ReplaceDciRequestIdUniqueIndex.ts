import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReplaceDciRequestIdUniqueIndex1795700000000 implements MigrationInterface {
  name = 'ReplaceDciRequestIdUniqueIndex1795700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_dci_request_id"`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_dci_request_id" ON "delivery_challan_items" ("request_id") WHERE "request_id" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_dci_request_id"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_dci_request_id" ON "delivery_challan_items" ("request_id") WHERE "request_id" IS NOT NULL`,
    );
  }
}
