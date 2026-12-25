import { Column, Entity, Exclusion, Index, PrimaryColumn } from 'typeorm';

export type RequestStatus =
  /** Saved here, the HR system has not been heard yet. */
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  /** Sent, but the answer was lost. The days may or may not be booked. */
  | 'UNCLEAR';

@Entity('requests')
@Index(['employeeId', 'createdAt'])
// Nobody can have leave twice on one day. The database refuses it, so two requests at the same moment cannot both get in.
@Exclusion(
  'one_leave_a_day',
  `USING gist ("employeeId" WITH =, daterange("startDate", "endDate", '[]') WITH &&) WHERE (status <> 'REJECTED')`,
)
export class RequestEntity {
  /** Chosen by the sender, so sending again is the same request. */
  @PrimaryColumn('varchar')
  id: string;

  @Column()
  employeeId: string;

  @Column()
  locationId: string;

  /** YYYY-MM-DD, so a time zone cannot move a day off. */
  @Column('date')
  startDate: string;

  @Column('date')
  endDate: string;

  @Column('double precision')
  days: number;

  @Column('varchar', { default: 'PENDING' })
  status: RequestStatus;

  @Column('varchar', { nullable: true })
  reason: string | null;

  /** How often the HR system was asked. */
  @Column('integer', { default: 0 })
  tries: number;

  @Column('bigint', { nullable: true })
  settledAt: number | null;

  @Index()
  @Column('bigint')
  createdAt: number;
}
