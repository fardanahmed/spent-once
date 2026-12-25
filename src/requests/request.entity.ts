import {
  AfterLoad,
  Column,
  Entity,
  Exclusion,
  Index,
  PrimaryColumn,
} from 'typeorm';

export type RequestStatus =
  /** Saved here, the HR system has not been heard yet. */
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  /** Sent, but the answer was lost. The days may or may not be booked. */
  | 'UNCLEAR';

/** The states without an answer. */
export const OPEN: RequestStatus[] = ['PENDING', 'UNCLEAR'];
/** After an hour without an answer a person has to look. */
export const PERSON_AFTER = 3_600_000;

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

  /** Not saved, it follows from the time. The days stay held: only the HR system can book them or give them back. */
  needsPerson: boolean;

  @AfterLoad()
  lookAtTheTime() {
    this.needsPerson =
      OPEN.includes(this.status) && this.createdAt <= Date.now() - PERSON_AFTER;
  }
}
