import { Column, Entity, PrimaryColumn } from 'typeorm';

/** What the HR system said at `syncedAt`. Never changed by a request. */
@Entity('balances')
export class BalanceEntity {
  @PrimaryColumn()
  employeeId: string;

  @PrimaryColumn()
  locationId: string;

  @Column('double precision')
  days: number;

  @Column('bigint')
  syncedAt: number;
}
