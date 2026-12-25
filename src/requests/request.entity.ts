import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

export type RequestStatus =
  /** Saved here, the HR system has not been heard yet. */
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  /** Sent, but the answer was lost. The days may or may not be booked. */
  | 'UNCLEAR';

@Entity('requests')
@Index(['employeeId', 'startDate'])
export class RequestEntity {
  /** Chosen by the sender, so sending again is the same request. */
  @PrimaryColumn('varchar')
  id: string;

  @Column()
  employeeId: string;

  @Column()
  locationId: string;

  /** YYYY-MM-DD, so a time zone cannot move a day off. */
  @Column()
  startDate: string;

  @Column()
  endDate: string;

  @Column('real')
  days: number;

  @Column('varchar', { default: 'PENDING' })
  status: RequestStatus;

  @Column('varchar', { nullable: true })
  reason: string | null;

  /** How often the HR system was asked. */
  @Column('integer', { default: 0 })
  tries: number;

  @Column('integer', { nullable: true })
  settledAt: number | null;

  @Index()
  @Column('integer')
  createdAt: number;
}
