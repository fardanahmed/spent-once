import { DataSource, DataSourceOptions } from 'typeorm';
import { BalanceEntity } from './balances/balance.entity';
import { SyncRunEntity } from './balances/sync-run.entity';
import { Tables1798156800000 } from './migrations/1798156800000-tables';
import { RequestEntity } from './requests/request.entity';

export const database: DataSourceOptions = {
  type: 'postgres',
  // Without it, PostgreSQL's own variables count: PGHOST, PGUSER and so on.
  url: process.env.DATABASE_URL,
  entities: [BalanceEntity, RequestEntity, SyncRunEntity],
  migrations: [Tables1798156800000],
  // Times are bigint, and those would arrive as text.
  parseInt8: true,
  // The migration does it.
  installExtensions: false,
};

/** For the command line: `npm run migrate`. */
export default new DataSource(database);
