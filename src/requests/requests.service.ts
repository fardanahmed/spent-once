import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, Repository } from 'typeorm';
import { BalancesService } from '../balances/balances.service';
import { HrClient } from '../hr/hr-client';
import { CreateRequestDto, problemWith } from './create-request.dto';
import { RequestEntity, RequestStatus } from './request.entity';

const OPEN: RequestStatus[] = ['PENDING', 'UNCLEAR'];
const FIELDS = [
  'employeeId',
  'locationId',
  'startDate',
  'endDate',
  'days',
] as const;

@Injectable()
export class RequestsService {
  private readonly logger = new Logger(RequestsService.name);

  constructor(
    @InjectRepository(RequestEntity)
    private readonly requests: Repository<RequestEntity>,
    private readonly hr: HrClient,
    private readonly balances: BalancesService,
  ) {}

  async submit(dto: CreateRequestDto): Promise<RequestEntity> {
    const problem = problemWith(dto);
    if (problem) throw new BadRequestException(problem);

    const isNew = await this.save(dto);
    const request = await this.requests.findOneBy({ id: dto.id });
    if (!request) {
      throw new ConflictException('There is already leave on these dates.');
    }
    if (FIELDS.some((field) => request[field] !== dto[field])) {
      throw new ConflictException('This id belongs to a different request.');
    }
    return isNew ? this.ask(request) : request;
  }

  /**
   * One statement, so two overlapping requests at the same moment cannot both get in.
   * False when nothing was saved: the id is here already, or the dates are taken.
   */
  private async save(dto: CreateRequestDto): Promise<boolean> {
    const saved: unknown[] = await this.requests.query(
      `INSERT INTO requests (id, employeeId, locationId, startDate, endDate, days, createdAt)
       SELECT ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (
         SELECT 1 FROM requests WHERE id != ? AND employeeId = ?
         AND status != 'REJECTED' AND startDate <= ? AND endDate >= ?)
       ON CONFLICT (id) DO NOTHING RETURNING id`,
      [
        dto.id,
        ...FIELDS.map((field) => dto[field]),
        Date.now(),
        dto.id,
        dto.employeeId,
        dto.endDate,
        dto.startDate,
      ],
    );
    return saved.length > 0;
  }

  /**
   * Safe to repeat: the HR system gets the same reference every time, and only
   * an open request can be settled.
   */
  private async ask(request: RequestEntity): Promise<RequestEntity> {
    const { id, employeeId, locationId, days } = request;
    let status: RequestStatus;
    let reason: string | null = null;
    try {
      const answer = await this.hr.book({
        reference: id,
        employeeId,
        locationId,
        days,
      });
      status = answer.booked ? 'APPROVED' : 'REJECTED';
      if (!answer.booked) reason = answer.reason;
    } catch (error) {
      status = 'UNCLEAR';
      this.logger.warn(`No clear answer for ${id}: ${String(error)}`);
    }
    await this.requests.update(
      { id, status: In(OPEN) },
      {
        status,
        reason,
        tries: () => 'tries + 1',
        settledAt: status === 'UNCLEAR' ? null : Date.now(),
      },
    );
    return this.get(id);
  }

  /** Asks again about every request without an answer, the ones a crash left behind included. */
  @Cron(CronExpression.EVERY_30_SECONDS)
  async settleOpen(): Promise<{ asked: number; settled: number }> {
    const open = await this.requests.find({
      where: [
        { status: 'UNCLEAR' },
        // A younger one may still be waiting for its first answer.
        {
          status: 'PENDING',
          createdAt: LessThan(Date.now() - 60_000),
        },
      ],
      // Least asked first, so one that never gets an answer cannot hold up the rest.
      order: { tries: 'ASC', createdAt: 'ASC' },
      take: 100,
    });
    let asked = 0;
    let settled = 0;
    for (const request of open) {
      asked++;
      const { status } = await this.ask(request);
      // Still no answer: the rest would wait for the same timeout.
      if (status === 'UNCLEAR') break;
      settled++;
    }
    // A sync may have seen these days before their answer came. Start from a fresh number.
    if (settled) await this.balances.sync();
    return { asked, settled };
  }

  async get(id: string): Promise<RequestEntity> {
    const request = await this.requests.findOneBy({ id });
    if (!request) throw new NotFoundException('No such request.');
    return request;
  }

  list(employeeId?: string): Promise<RequestEntity[]> {
    return this.requests.find({
      where: employeeId === undefined ? {} : { employeeId },
      order: { createdAt: 'DESC' },
      take: 100,
    });
  }
}
