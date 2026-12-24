import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('sync_runs')
export class SyncRunEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column('integer')
  startedAt: number;

  @Column()
  ok: boolean;

  @Column()
  details: string;
}
