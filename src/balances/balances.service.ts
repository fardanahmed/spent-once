import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { HrClient } from '../hr/hr-client';
import { BalanceEntity } from './balance.entity';
import { SyncRunEntity } from './sync-run.entity';

export interface BalanceView {
  employeeId: string;
  locationId: string;
  syncedAt: number;
  /** Left for sure: the synced number, less everything approved or unclear since. */
  available: number;
  /** Part of the difference that has no answer yet. */
  waiting: number;
}

@Injectable()
export class BalancesService {
  private readonly logger = new Logger(BalancesService.name);

  constructor(
    @InjectRepository(BalanceEntity)
    private readonly balances: Repository<BalanceEntity>,
    @InjectRepository(SyncRunEntity)
    private readonly runs: Repository<SyncRunEntity>,
    private readonly hr: HrClient,
  ) {}

  /**
   * Worked out from the requests instead of stored, so an approval and its
   * balance cannot disagree. A booking made while a sync runs may be counted
   * twice until the next one: too few days shown, never too many.
   */
  list(employeeId?: string): Promise<BalanceView[]> {
    return this.balances.query(
      `SELECT b."employeeId", b."locationId", b."syncedAt",
              GREATEST(b.days - COALESCE(SUM(r.days), 0), 0) AS available,
              COALESCE(SUM(r.days) FILTER (WHERE r.status <> 'APPROVED'), 0) AS waiting
       FROM balances b LEFT JOIN requests r
         ON r."employeeId" = b."employeeId" AND r."locationId" = b."locationId"
        AND (r.status IN ('PENDING', 'UNCLEAR')
          OR (r.status = 'APPROVED' AND r."settledAt" > b."syncedAt"))
       WHERE $1::text IS NULL OR b."employeeId" = $1
       GROUP BY b."employeeId", b."locationId"
       ORDER BY b."employeeId", b."locationId"`,
      [employeeId ?? null],
    );
  }

  @Cron(CronExpression.EVERY_DAY_AT_2AM)
  async sync(): Promise<SyncRunEntity> {
    const startedAt = Date.now();
    let ok = true;
    let details: string;
    try {
      const rows = await this.hr.balances();
      await this.balances.upsert(
        rows.map(({ employeeId, locationId, days }) => ({
          employeeId,
          locationId,
          days,
          syncedAt: startedAt,
        })),
        ['employeeId', 'locationId'],
      );
      // Whoever is not in the answer has left, or moved to another location.
      await this.balances.query(
        `DELETE FROM balances WHERE ("employeeId", "locationId")
         NOT IN (SELECT * FROM unnest($1::text[], $2::text[]))`,
        [
          rows.map(({ employeeId }) => employeeId),
          rows.map(({ locationId }) => locationId),
        ],
      );
      details = `${rows.length} balances`;
    } catch (error) {
      ok = false;
      details = 'The HR system did not send its balances.';
      this.logger.error(`Sync failed: ${String(error)}`);
    }
    return this.runs.save({ startedAt, ok, details });
  }

  history(): Promise<SyncRunEntity[]> {
    return this.runs.find({ order: { id: 'DESC' }, take: 30 });
  }
}
