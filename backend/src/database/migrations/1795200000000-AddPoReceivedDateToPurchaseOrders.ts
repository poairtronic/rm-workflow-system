import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPoReceivedDateToPurchaseOrders1795200000000 implements MigrationInterface {
  name = 'AddPoReceivedDateToPurchaseOrders1795200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "purchase_orders" ADD COLUMN IF NOT EXISTS "po_received_date" date`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "purchase_orders" DROP COLUMN IF EXISTS "po_received_date"`,
    );
  }
}
