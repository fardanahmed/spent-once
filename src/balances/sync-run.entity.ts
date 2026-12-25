import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('sync_runs')
export class SyncRunEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column('bigint')
  startedAt: number;

  @Column()
  ok: boolean;

  @Column()
  details: string;
}
