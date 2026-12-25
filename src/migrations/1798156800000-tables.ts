import { MigrationInterface, QueryRunner } from 'typeorm';

export class Tables1798156800000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    // Lets one constraint compare a name (=) and a range of days (&&).
    await runner.query('CREATE EXTENSION IF NOT EXISTS btree_gist');
    await runner.query(`
      CREATE TABLE "requests" (
        "id" character varying NOT NULL,
        "employeeId" character varying NOT NULL,
        "locationId" character varying NOT NULL,
        "startDate" date NOT NULL,
        "endDate" date NOT NULL,
        "days" double precision NOT NULL,
        "status" character varying NOT NULL DEFAULT 'PENDING',
        "reason" character varying,
        "tries" integer NOT NULL DEFAULT 0,
        "settledAt" bigint,
        "createdAt" bigint NOT NULL,
        CONSTRAINT "PK_0428f484e96f9e6a55955f29b5f" PRIMARY KEY ("id"),
        CONSTRAINT "one_leave_a_day" EXCLUDE USING gist (
          "employeeId" WITH =,
          daterange("startDate", "endDate", '[]') WITH &&
        ) WHERE (status <> 'REJECTED')
      )`);
    await runner.query(
      'CREATE INDEX "IDX_082c988c56342f6024967caa53" ON "requests" ("createdAt")',
    );
    await runner.query(
      'CREATE INDEX "IDX_c2dc2a16e7b9f463704d2b8c90" ON "requests" ("employeeId", "createdAt")',
    );
    await runner.query(`
      CREATE TABLE "balances" (
        "employeeId" character varying NOT NULL,
        "locationId" character varying NOT NULL,
        "days" double precision NOT NULL,
        "syncedAt" bigint NOT NULL,
        CONSTRAINT "PK_1be48e3f75443bc916d631c55bb" PRIMARY KEY ("employeeId", "locationId")
      )`);
    await runner.query(`
      CREATE TABLE "sync_runs" (
        "id" SERIAL NOT NULL,
        "startedAt" bigint NOT NULL,
        "ok" boolean NOT NULL,
        "details" character varying NOT NULL,
        CONSTRAINT "PK_adf13fff41a683b3b991fb90b11" PRIMARY KEY ("id")
      )`);
  }

  async down(runner: QueryRunner) {
    await runner.query('DROP TABLE "requests", "balances", "sync_runs"');
  }
}
