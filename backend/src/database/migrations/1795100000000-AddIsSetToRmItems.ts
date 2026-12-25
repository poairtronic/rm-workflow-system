import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddIsSetToRmItems1795100000000 implements MigrationInterface {
  name = 'AddIsSetToRmItems1795100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "rm_items" ADD COLUMN IF NOT EXISTS "is_set" boolean NOT NULL DEFAULT false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "rm_items" DROP COLUMN IF EXISTS "is_set"`,
    );
  }
}
