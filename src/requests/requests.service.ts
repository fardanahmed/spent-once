import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, In, LessThanOrEqual, MoreThan, Repository } from 'typeorm';
import { BalancesService } from '../balances/balances.service';
import { HrClient } from '../hr/hr-client';
import {
  CreateRequestDto,
  outOfRange,
  problemWith,
} from './create-request.dto';
import { asOneTry, countCall, Waiting, watch } from './measure';
import {
  OPEN,
  PERSON_AFTER,
  RequestEntity,
  RequestStatus,
} from './request.entity';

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
  ) {
    watch(() => this.waiting());
  }

  async submit(dto: CreateRequestDto): Promise<RequestEntity> {
    const wrongYear = outOfRange(dto);
    const problem =
      wrongYear && !(await this.requests.existsBy({ id: dto.id }))
        ? wrongYear
        : problemWith(dto);
    if (problem) throw new BadRequestException(problem);
    // The balance is not checked here. Ours may be old, so whether there are enough days is for the HR system to say.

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
   * The database lets in one request per id and one per day of leave.
   * False when it saved nothing: the id is here already, or the dates are taken.
   */
  private async save(dto: CreateRequestDto): Promise<boolean> {
    const saved = await this.requests
      .createQueryBuilder()
      .insert()
      .values({ ...dto, createdAt: Date.now() })
      // ON CONFLICT DO NOTHING. A plain INSERT is refused as well, but many at the same moment stop each other (deadlock).
      .orIgnore()
      .returning('id')
      .execute();
    return (saved.raw as unknown[]).length > 0;
  }

  /**
   * Safe to repeat: the HR system gets the same reference every time, and only
   * an open request can be settled.
   */
  private ask(request: RequestEntity): Promise<RequestEntity> {
    return asOneTry(request.id, () => this.askOnce(request));
  }

  private async askOnce(request: RequestEntity): Promise<RequestEntity> {
    const { id, employeeId, locationId, days } = request;
    const start = performance.now();
    let status: Exclude<RequestStatus, 'PENDING'>;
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
      // fetch only says that it failed. Why is one step further down.
      const { cause } = error as { cause?: { message: string; code?: string } };
      const why = cause ? cause.message || cause.code : String(error);
      this.logger.warn(
        request.needsPerson
          ? `No answer for ${id} for over an hour, a person has to look: ${why}`
          : `No clear answer for ${id}: ${why}`,
      );
    }
    countCall(status, start);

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

  @Cron(CronExpression.EVERY_30_SECONDS)
  keepAsking() {
    return this.askSince(Date.now() - PERSON_AFTER);
  }

  /** The ones that need a person as well. Asking them is still safe, and after a long outage it clears them up. */
  @Cron(CronExpression.EVERY_HOUR)
  settleOpen() {
    return this.askSince(0);
  }

  /** Asks again about every request without an answer, the ones a crash left behind included. */
  private async askSince(
    since: number,
  ): Promise<{ asked: number; settled: number }> {
    const open = await this.requests.find({
      where: [
        { status: 'UNCLEAR', createdAt: MoreThan(since) },
        // A younger one may still be waiting for its first answer.
        { status: 'PENDING', createdAt: Between(since, Date.now() - 60_000) },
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

  /** In numbers, for the alarm. */
  async waiting(): Promise<Waiting> {
    const [row] = await this.requests.query<Waiting[]>(
      `SELECT count(*) FILTER (WHERE status = 'PENDING')::int AS pending,
              count(*) FILTER (WHERE status = 'UNCLEAR')::int AS unclear,
              count(DISTINCT "employeeId")::int AS people,
              coalesce($1 - min("createdAt"), 0)::float8 / 1000 AS longest,
              count(*) FILTER (WHERE "createdAt" <= $1 - $2)::int AS "needPerson"
         FROM requests WHERE status = ANY($3)`,
      [Date.now(), PERSON_AFTER, OPEN],
    );
    return row;
  }

  /** Oldest first: whoever looks starts with the one that has waited longest. */
  needPerson(): Promise<RequestEntity[]> {
    return this.requests.find({
      where: {
        status: In(OPEN),
        createdAt: LessThanOrEqual(Date.now() - PERSON_AFTER),
      },
      order: { createdAt: 'ASC' },
      take: 100,
    });
  }

  list(employeeId?: string): Promise<RequestEntity[]> {
    return this.requests.find({
      where: employeeId === undefined ? {} : { employeeId },
      order: { createdAt: 'DESC' },
      take: 100,
    });
  }
}
