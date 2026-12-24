import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BalanceEntity } from './balances/balance.entity';
import { BalancesController } from './balances/balances.controller';
import { BalancesService } from './balances/balances.service';
import { SyncRunEntity } from './balances/sync-run.entity';
import { DemoHrController } from './hr/demo-hr.controller';
import { HrClient } from './hr/hr-client';
import { RequestEntity } from './requests/request.entity';
import { RequestsController } from './requests/requests.controller';
import { RequestsService } from './requests/requests.service';

const entities = [BalanceEntity, RequestEntity, SyncRunEntity];

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'better-sqlite3',
      database: process.env.DATABASE_FILE ?? 'spent-once.sqlite',
      entities,
      // shortcut: tables follow the code at start, use migrations before the first real release.
      synchronize: true,
    }),
    TypeOrmModule.forFeature(entities),
    ScheduleModule.forRoot(),
  ],
  controllers: [
    BalancesController,
    RequestsController,
    // The pretend HR system never runs next to a real one.
    ...(process.env.HR_URL ? [] : [DemoHrController]),
  ],
  providers: [HrClient, BalancesService, RequestsService],
})
export class AppModule {}
