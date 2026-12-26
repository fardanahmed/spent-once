import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import {
  Agent,
  createServer,
  IncomingMessage,
  request,
  RequestListener,
  ServerResponse,
} from 'node:http';
import { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';

// The tests empty every table, so they never touch DATABASE_URL.
// Without a server of their own they run on the PostgreSQL that the demo has in the browser. It has one connection.
const server = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = server ?? '';
if (!server) jest.doMock('pg', () => jest.requireActual('../demo/pg.js'));
import { AppModule } from '../src/app.module';
import tables from '../src/database';
import { RequestsService } from '../src/requests/requests.service';
import { configure, stop } from '../src/main';

// The service takes leave from last year to five years ahead, so these dates go along with the clock.
const year = new Date().getFullYear();
const next = year + 1;

let app: NestExpressApplication;
let base: string;

beforeAll(async () => {
  await tables.initialize();
  await tables.runMigrations();
}, 60_000);

afterAll(() => tables.destroy());

beforeEach(async () => {
  await tables.query('TRUNCATE requests, balances, sync_runs');
  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  module.useLogger(false);
  app = configure(module.createNestApplication<NestExpressApplication>());
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  // The service reaches the pretend HR system over real HTTP, so a dropped line is a dropped line.
  process.env.PORT = String(port);
  base = `http://127.0.0.1:${port}`;
  await post('/sync');
});

afterEach(async () => {
  delete process.env.HR_URL;
  await app.close();
});

async function call(path: string, body?: unknown, method = 'GET') {
  const response = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  return { status: response.status, body: await response.json() };
}
const post = (path: string, body: unknown = {}) => call(path, body, 'POST');
const hr = (mode: string) => post('/demo-hr/mode', { mode });
const leave = (over: object = {}) => ({
  id: randomUUID(),
  employeeId: 'amir',
  locationId: 'lahore',
  startDate: `${next}-03-01`,
  endDate: `${next}-03-02`,
  days: 2,
  ...over,
});
const hrBook = async () => (await call('/demo-hr/state')).body;
const available = async (employeeId = 'amir') =>
  (await call(`/balances?employeeId=${employeeId}`)).body[0];

/** Puts another server in the place of the pretend HR system. */
async function withServer(answer: RequestListener, run: () => Promise<void>) {
  const server = createServer(answer);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  process.env.HR_URL = `http://127.0.0.1:${port}/`;
  try {
    await run();
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

describe('a normal day', () => {
  it('approves, and both books show the same days', async () => {
    const sent = leave();
    const { status, body } = await post('/requests', sent);
    expect(status).toBe(201);
    expect(body).toEqual({
      ...sent,
      status: 'APPROVED',
      needsPerson: false,
      tries: 1,
      reason: null,
      createdAt: expect.any(Number),
      settledAt: expect.any(Number),
    });
    expect(await available()).toEqual({
      employeeId: 'amir',
      locationId: 'lahore',
      available: 10,
      waiting: 0,
      syncedAt: expect.any(Number),
    });
    expect((await hrBook()).balances[0].days).toBe(10);
  });

  it('passes on the reason when the HR system says no', async () => {
    const { body } = await post(
      '/requests',
      leave({ employeeId: 'sana', endDate: `${next}-03-09`, days: 5 }),
    );
    expect(body).toMatchObject({
      status: 'REJECTED',
      reason: 'Only 4 days left.',
    });
    expect((await hrBook()).bookings).toHaveLength(0);
  });

  it('keeps the balance of each location apart', async () => {
    await post('/requests', leave({ employeeId: 'sana', locationId: 'dubai' }));
    const { body } = await call('/balances?employeeId=sana');
    expect(body.map((b: any) => [b.locationId, b.available])).toEqual([
      ['dubai', 7],
      ['lahore', 4],
    ]);
  });
});

describe('the HR system books the days, then hangs up', () => {
  it('says so, holds the days, and settles later without booking twice', async () => {
    await hr('hangs-up');
    const sent = leave();
    const { body } = await post('/requests', sent);
    expect(body).toMatchObject({ status: 'UNCLEAR', settledAt: null });
    expect(await available()).toMatchObject({ available: 10, waiting: 2 });

    await hr('answers');
    expect((await post('/requests/settle')).body).toEqual({
      asked: 1,
      settled: 1,
    });
    expect((await call(`/requests/${sent.id}`)).body).toMatchObject({
      status: 'APPROVED',
      tries: 2,
    });
    const book = await hrBook();
    expect(book.bookings).toHaveLength(1);
    expect(book.balances[0].days).toBe(10);
    expect(await available()).toMatchObject({ available: 10, waiting: 0 });
  });

  it('sending the same request again changes nothing', async () => {
    await hr('hangs-up');
    const sent = leave();
    await post('/requests', sent);
    const again = await post('/requests', sent);
    expect(again.body).toMatchObject({ id: sent.id, status: 'UNCLEAR' });
    expect((await hrBook()).balances[0].days).toBe(10);
  });

  it('a new request for the same dates is refused while the first is unclear', async () => {
    await hr('hangs-up');
    await post('/requests', leave());
    expect((await post('/requests', leave())).status).toBe(409);
  });

  it('counts the days once when the answer and the sync share a millisecond', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
      await hr('hangs-up');
      await post('/requests', leave());
      await hr('answers');
      await post('/requests/settle');
      expect(await available()).toMatchObject({ available: 10, waiting: 0 });
    } finally {
      now.mockRestore();
    }
  });

  it('a sync in between does not take the days off twice for good', async () => {
    await hr('hangs-up');
    await post('/requests', leave());
    await hr('answers');
    await post('/sync');
    await post('/requests/settle');
    expect(await available()).toMatchObject({ available: 10, waiting: 0 });
  });
});

describe('other bad days', () => {
  it('treats no connection and a late answer the same way: unclear', async () => {
    await hr('down');
    const first = leave();
    expect((await post('/requests', first)).body.status).toBe('UNCLEAR');
    expect((await hrBook()).bookings).toHaveLength(0);
    await hr('slow');
    const second = leave({
      startDate: `${next}-04-01`,
      endDate: `${next}-04-02`,
    });
    expect((await post('/requests', second)).body.status).toBe('UNCLEAR');

    await hr('answers');
    await post('/requests/settle');
    expect((await hrBook()).bookings).toHaveLength(2);
    expect(await available()).toMatchObject({ available: 8, waiting: 0 });
  });

  it('can still turn a request down when the answer finally comes', async () => {
    await hr('down');
    const sent = leave({
      employeeId: 'sana',
      endDate: `${next}-03-09`,
      days: 5,
    });
    await post('/requests', sent);
    await hr('answers');
    await post('/requests/settle');
    expect((await call(`/requests/${sent.id}`)).body.status).toBe('REJECTED');
    expect((await available('sana')).waiting).toBe(0);
  });

  it('calls for a person after an hour, keeps the days, and still takes the answer', async () => {
    await hr('hangs-up');
    const [old, young] = [
      leave(),
      leave({ startDate: `${next}-04-01`, endDate: `${next}-04-02` }),
    ];
    await post('/requests', old);
    const get = async (id: string) => (await call(`/requests/${id}`)).body;
    const service = app.get(RequestsService);
    expect(await get(old.id)).toMatchObject({ needsPerson: false, tries: 1 });
    expect(await service.keepAsking()).toMatchObject({ asked: 1 });

    await post('/demo-hr/hour');
    await post('/requests', young);
    expect(await get(old.id)).toMatchObject({
      status: 'UNCLEAR',
      needsPerson: true,
    });
    const listed = (await call('/requests/needs-person')).body;
    expect(listed.map(({ id }: any) => id)).toEqual([old.id]);
    expect(await available()).toMatchObject({ available: 8, waiting: 4 });
    // Every 30 seconds only the young one is asked about, and the dates of the old one stay taken.
    // Two rounds: a round without an answer ends at the first one, and the least asked goes first.
    await service.keepAsking();
    await service.keepAsking();
    expect((await get(old.id)).tries).toBe(2);
    expect((await get(young.id)).tries).toBe(3);
    expect((await post('/requests', leave())).status).toBe(409);

    await hr('answers');
    expect(await service.settleOpen()).toEqual({ asked: 2, settled: 2 });
    expect(await get(old.id)).toMatchObject({
      status: 'APPROVED',
      needsPerson: false,
    });
    expect((await hrBook()).bookings).toHaveLength(2);
    expect((await call('/requests/needs-person')).body).toEqual([]);
  });

  it('counts people for the alarm, not only requests, and is back at nothing afterwards', async () => {
    const service = app.get(RequestsService);
    const nobody = {
      pending: 0,
      unclear: 0,
      people: 0,
      longest: 0,
      needPerson: 0,
    };
    expect(await service.waiting()).toEqual(nobody);

    await hr('down');
    await post('/requests', leave());
    await post('/demo-hr/hour');
    await post(
      '/requests',
      leave({ startDate: `${next}-04-01`, endDate: `${next}-04-02` }),
    );
    await post('/requests', leave({ employeeId: 'sana' }));
    // A crash left this one behind.
    await tables.query(
      `UPDATE requests SET status = 'PENDING' WHERE "employeeId" = 'sana'`,
    );
    const { longest, ...now } = await service.waiting();
    expect(now).toEqual({ pending: 1, unclear: 2, people: 2, needPerson: 1 });
    expect(longest).toBeGreaterThanOrEqual(3600);
    expect(longest).toBeLessThan(3630);

    await hr('answers');
    await tables.query(
      `UPDATE requests SET status = 'UNCLEAR' WHERE status = 'PENDING'`,
    );
    await post('/requests/settle');
    expect(await service.waiting()).toEqual(nobody);
  });

  it('picks up a request that a crash left behind, but none that is still on its way', async () => {
    const saved = (id: string, day: string, age: number) =>
      tables.query(
        `INSERT INTO requests (id, "employeeId", "locationId", "startDate", "endDate", days, "createdAt")
         VALUES ($1, 'amir', 'lahore', $2, $2, 1, $3)`,
        [id, day, Date.now() - age],
      );
    const [crashed, onItsWay] = [randomUUID(), randomUUID()];
    await saved(crashed, `${next}-03-01`, 300_000);
    await saved(onItsWay, `${next}-03-02`, 1000);
    await app.get(RequestsService).settleOpen();
    const status = async (id: string) =>
      (await call(`/requests/${id}`)).body.status;
    expect(await status(crashed)).toBe('APPROVED');
    expect(await status(onItsWay)).toBe('PENDING');
  });

  it('keeps the old balances when a sync fails, and records it', async () => {
    await hr('down');
    expect((await post('/sync')).body).toMatchObject({ ok: false });
    expect((await available()).available).toBe(12);
    expect((await call('/sync')).body.map((run: any) => run.ok)).toEqual([
      false,
      true,
    ]);
  });

  it.each([
    ['a server error with a page of HTML', 500, '<h1>Oops</h1>'],
    ['"fine" without saying it was booked', 200, '{"ok":true}'],
    ['nothing at all', 200, 'null'],
    ['a refusal without a reason', 422, '{}'],
    ['"booked" with a server error', 500, '{"booked":true}'],
    ['a reason with a server error', 500, '{"reason":"Out of memory"}'],
    [
      'balances with a server error',
      500,
      '[{"employeeId":"amir","locationId":"lahore","days":1}]',
    ],
    [
      'two balances for one person',
      200,
      '[{"employeeId":"amir","locationId":"lahore","days":1},{"employeeId":"amir","locationId":"lahore","days":2}]',
    ],
    [
      'a balance that is no number',
      200,
      '[{"employeeId":"amir","locationId":"lahore","days":"1"}]',
    ],
  ])('does not guess when the answer is %s', (_, code, text) =>
    withServer(
      (_req, res) => res.writeHead(code).end(text),
      async () => {
        expect((await post('/requests', leave())).body.status).toBe('UNCLEAR');
        expect((await post('/sync')).body.ok).toBe(false);
      },
    ),
  );
});

it('never says that less than nothing is left', async () => {
  await hr('down');
  for (const month of ['03', '04', '05']) {
    await post(
      '/requests',
      leave({
        startDate: `${next}-${month}-01`,
        endDate: `${next}-${month}-05`,
        days: 5,
      }),
    );
  }
  expect((await call('/balances?employeeId=amir')).body).toMatchObject([
    { available: 0, waiting: 15 },
  ]);
});

it('takes an empty HR_URL for none', async () => {
  process.env.HR_URL = '';
  expect((await post('/sync')).body.ok).toBe(true);
});

describe('an HR system that is odd in one place', () => {
  /** `answer` gets the reference or, for balances, nothing. */
  const withHr = (
    answer: (reference?: string) => unknown,
    run: () => Promise<void>,
  ) =>
    withServer((req, res) => {
      let text = '';
      req.on('data', (part) => (text += part));
      req.on('end', () => {
        const body = text && (JSON.parse(text) as { reference: string });
        const reply = answer(body ? body.reference : undefined);
        if (reply === undefined) return res.writeHead(500).end();
        res.end(JSON.stringify(reply));
      });
    }, run);

  it('one request it never answers does not hold up the others', async () => {
    await hr('down');
    const stuck = leave();
    const fine = leave({
      startDate: `${next}-04-01`,
      endDate: `${next}-04-02`,
    });
    await post('/requests', stuck);
    await post('/requests', fine);
    await withHr(
      (reference) =>
        reference === stuck.id ? undefined : { booked: true, reason: null },
      async () => {
        // The first round stops at the one without an answer, the second starts with the other.
        const settle = async () => (await post('/requests/settle')).body;
        expect(await settle()).toEqual({ asked: 1, settled: 0 });
        expect(await settle()).toEqual({ asked: 2, settled: 1 });
        const { body } = await call('/requests');
        expect(body.map((r: any) => [r.id, r.status])).toEqual([
          [fine.id, 'APPROVED'],
          [stuck.id, 'UNCLEAR'],
        ]);
      },
    );
  });

  it('is not asked about a refused request again, also when other leave has its dates now', async () => {
    const refused = leave({
      employeeId: 'sana',
      endDate: `${next}-03-09`,
      days: 5,
    });
    await post('/requests', refused);
    await post('/requests', leave({ employeeId: 'sana' }));
    const asked: unknown[] = [];
    await withHr(
      (reference) => {
        asked.push(reference);
        return { booked: true };
      },
      async () => {
        const again = await post('/requests', refused);
        expect(again.body.status).toBe('REJECTED');
      },
    );
    expect(asked).toEqual([]);
  });

  it('does not forget a booking that is made while a sync runs', async () => {
    let answerSync = () => {};
    let syncArrived = () => {};
    const arrived = new Promise<void>((resolve) => (syncArrived = resolve));
    await withServer(
      (req, res) => {
        if (req.url !== '/balances') return res.end('{"booked":true}');
        const before = [{ employeeId: 'amir', locationId: 'lahore', days: 12 }];
        answerSync = () => res.end(JSON.stringify(before));
        syncArrived();
      },
      async () => {
        const sync = post('/sync');
        await Promise.race([arrived, sync]);
        await post('/requests', leave());
        answerSync();
        expect((await sync).body.ok).toBe(true);
      },
    );
    expect((await available()).available).toBe(10);
  });

  it('forgets the balance of someone who left', async () => {
    await withHr(
      () => [{ employeeId: 'amir', locationId: 'lahore', days: 3 }],
      async () => {
        await post('/sync');
        const { body } = await call('/balances');
        expect(body.map((b: any) => [b.employeeId, b.available])).toEqual([
          ['amir', 3],
        ]);
      },
    );
  });

  it('does not believe that everybody left', async () => {
    await withHr(
      () => [],
      async () => {
        expect((await post('/sync')).body.ok).toBe(false);
        expect((await call('/balances')).body).toHaveLength(3);
      },
    );
  });
});

describe('everything at once', () => {
  it('ten copies of one request are one booking', async () => {
    const sent = leave();
    const answers = await Promise.all(
      Array.from({ length: 10 }, () => post('/requests', sent)),
    );
    expect(answers.every(({ status }) => status === 201)).toBe(true);
    expect((await hrBook()).bookings).toHaveLength(1);
    expect((await call('/requests')).body).toHaveLength(1);
  });

  it('ten different requests for the same dates: one gets in', async () => {
    const answers = await Promise.all(
      Array.from({ length: 10 }, () => post('/requests', leave())),
    );
    const count = (code: number) =>
      answers.filter(({ status }) => status === code).length;
    expect([count(201), count(409)]).toEqual([1, 9]);
    expect((await hrBook()).balances[0].days).toBe(10);
  });

  // The stand-in has one connection, so nothing is ever really at the same moment there.
  (server ? it : it.skip).each([
    ['ROLLBACK', 1],
    ['COMMIT', 0],
  ])(
    'ten requests while other leave on their dates is half saved, then %s: %i get in',
    async (end, getIn) => {
      const other = tables.createQueryRunner();
      await other.query('BEGIN');
      await other.query(
        `INSERT INTO requests (id, "employeeId", "locationId", "startDate", "endDate", days, "createdAt")
         VALUES ('other', 'amir', 'lahore', '${next}-03-02', '${next}-03-03', 2, 0)`,
      );
      let answered = 0;
      const sent = Array.from({ length: 10 }, async () => {
        const { status } = await post('/requests', leave());
        answered++;
        return status;
      });
      const waiting = async () =>
        (await tables.query('SELECT FROM pg_locks WHERE NOT granted')).length;
      while (answered + (await waiting()) < 10);
      const tooEarly = answered;
      await other.query(end);
      await other.release();

      expect(tooEarly).toBe(0);
      const codes = await Promise.all(sent);
      expect(codes.filter((code) => code === 201)).toHaveLength(getIn);
      expect(codes.filter((code) => code === 409)).toHaveLength(10 - getIn);
      expect((await call('/requests')).body).toHaveLength(1);
      expect((await hrBook()).bookings).toHaveLength(getIn);
    },
  );

  it('an answer that got lost cannot undo one that arrived', async () => {
    await hr('down');
    const sent = leave();
    await post('/requests', sent);
    const asked: ServerResponse[] = [];
    await withServer(
      (req, res) => {
        if (req.url === '/balances') return res.end('[]');
        asked.push(res);
        if (asked.length < 2) return;
        asked[0].end('{"booked":true}');
        setTimeout(() => asked[1].destroy(), 100);
      },
      async () => {
        await Promise.all([post('/requests/settle'), post('/requests/settle')]);
      },
    );
    expect((await call(`/requests/${sent.id}`)).body.status).toBe('APPROVED');
  });

  it('two checks at the same moment settle a request once', async () => {
    await hr('hangs-up');
    await post('/requests', leave());
    await hr('answers');
    await Promise.all([post('/requests/settle'), post('/requests/settle')]);
    expect((await hrBook()).balances[0].days).toBe(10);
    expect(await available()).toMatchObject({ available: 10, waiting: 0 });
  });
});

describe('what comes in', () => {
  it.each([
    ['no id', { id: undefined }, 'id must be a UUID'],
    ['an id that is not a UUID', { id: '1' }, 'id must be a UUID'],
    ['no name', { employeeId: '' }, 'employeeId must be longer'],
    ['a page of name', { employeeId: 'x'.repeat(101) }, 'must be shorter'],
    ['a zero byte', { employeeId: 'amir\0' }, 'employeeId must be text'],
    ['30 February', { startDate: `${next}-02-30` }, 'must be a real date'],
    ['the year 0', { startDate: '0000-03-01' }, 'must be a real date'],
    ['two years ago', { startDate: `${year - 2}-12-31` }, `from ${year - 1}`],
    ['six years ahead', { endDate: `${year + 6}-01-01` }, `to ${year + 5}`],
    ['a time', { startDate: `${next}-03-01T00:00:00Z` }, 'must be a real date'],
    ['an end before the start', { endDate: `${next}-02-01` }, 'is before the'],
    ['more days than the calendar has', { days: 3 }, '3 days of leave in 2'],
    ['a third of a day', { days: 1.33 }, 'Days come in halves'],
    ['zero days', { days: 0 }, 'must not be less than 0.5'],
    ['over a year', { endDate: `${next + 2}-01-01`, days: 367 }, 'than 366'],
    ['days as text', { days: '2' }, 'days must be a number'],
    ['a field we do not know', { status: 'APPROVED' }, 'should not exist'],
  ])('refuses %s and says why', async (_, over, reason) => {
    const { status, body } = await post('/requests', leave(over));
    expect(status).toBe(400);
    expect(String(body.message)).toContain(reason);
    expect((await call('/requests')).body).toHaveLength(0);
  });

  it('takes the first day of last year and the last one five years ahead', async () => {
    for (const day of [`${year - 1}-01-01`, `${year + 5}-12-31`]) {
      const sent = leave({ startDate: day, endDate: day, days: 1 });
      expect((await post('/requests', sent)).status).toBe(201);
    }
  });

  it('gives the stored answer when old leave is sent again after New Year', async () => {
    const sent = leave();
    await post('/requests', sent);
    const old = {
      startDate: `${year - 2}-12-30`,
      endDate: `${year - 2}-12-31`,
    };
    await tables.query(
      'UPDATE requests SET "startDate" = $1, "endDate" = $2 WHERE id = $3',
      [old.startDate, old.endDate, sent.id],
    );
    const again = await post('/requests', { ...sent, ...old });
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({ ...old, status: 'APPROVED', tries: 1 });
  });

  it('refuses leave that shares a day with other leave of the same person', async () => {
    await post('/requests', leave());
    const status = async (startDate: string, endDate: string, over = {}) =>
      (await post('/requests', leave({ startDate, endDate, days: 1, ...over })))
        .status;
    expect(await status(`${next}-02-28`, `${next}-03-01`)).toBe(409);
    expect(await status(`${next}-03-02`, `${next}-03-03`)).toBe(409);
    expect(await status(`${next}-03-03`, `${next}-03-04`)).toBe(201);
    const sana = { employeeId: 'sana' };
    expect(await status(`${next}-03-01`, `${next}-03-02`, sana)).toBe(201);
  });

  it('shows the newest 100 requests and the last 30 syncs', async () => {
    await tables.query(
      `INSERT INTO requests (id, "employeeId", "locationId", "startDate", "endDate", days, "createdAt")
       SELECT i, 'amir', 'lahore', date '${next}-03-01' + i, date '${next}-03-01' + i, 1, i
       FROM generate_series(1, 101) AS i`,
    );
    for (let i = 0; i < 30; i++) await post('/sync');
    expect((await call('/requests')).body).toHaveLength(100);
    expect((await call('/sync')).body).toHaveLength(30);
  });

  it('takes half a day', async () => {
    const half = leave({ endDate: `${next}-03-01`, days: 0.5 });
    expect((await post('/requests', half)).body.status).toBe('APPROVED');
    expect((await available()).available).toBe(11.5);
  });

  it('refuses an id that was used for something else', async () => {
    const sent = leave();
    await post('/requests', sent);
    const other = { ...sent, days: 1 };
    expect((await post('/requests', other)).status).toBe(409);
  });

  it('lets someone ask again after a no', async () => {
    const wanted = { employeeId: 'sana', endDate: `${next}-03-09` };
    await post('/requests', leave({ ...wanted, days: 5 }));
    const second = await post('/requests', leave({ ...wanted, days: 4 }));
    expect(second.body.status).toBe('APPROVED');
  });

  it('lists the newest request first', async () => {
    const first = leave();
    const second = leave({
      startDate: `${next}-04-01`,
      endDate: `${next}-04-02`,
    });
    await post('/requests', first);
    await post('/requests', second);
    const { body } = await call('/requests');
    expect(body.map((r: any) => r.id)).toEqual([second.id, first.id]);
    expect((await call('/requests?employeeId=sana')).body).toEqual([]);
  });

  it.each([
    '?employeeId=amir&employeeId=sana',
    '?employeeid=amir',
    '?employeeId=%00',
  ])('refuses the filter %s instead of showing everybody', async (filter) => {
    expect((await call(`/requests${filter}`)).status).toBe(400);
    expect((await call(`/balances${filter}`)).status).toBe(400);
  });

  it('answers 404 for a request nobody made', async () => {
    expect((await call(`/requests/${randomUUID()}`)).status).toBe(404);
  });
});

it('has the tables that the code expects', async () => {
  const { upQueries } = await tables.driver.createSchemaBuilder().log();
  expect(upQueries.map(({ query }) => query)).toEqual([]);
});

it('is ready only when the database and its tables are', async () => {
  expect(await call('/health')).toEqual({ status: 200, body: { ok: true } });
  await tables.query('ALTER TABLE requests RENAME TO gone');
  try {
    expect((await call('/health')).status).toBe(503);
  } finally {
    await tables.query('ALTER TABLE gone RENAME TO requests');
  }
});

it('finishes what has begun when it is told to stop, and then lets go of the sender', async () => {
  // Each keeps one connection open, as a proxy does. fetch would take a new one.
  const busy = new Agent({ keepAlive: true, maxSockets: 1 });
  const quiet = new Agent({ keepAlive: true, maxSockets: 1 });
  const send = (agent: Agent, method: string, path: string, body?: unknown) =>
    new Promise<IncomingMessage & { json: any }>((done, failed) => {
      const headers = { 'content-type': 'application/json' };
      request(base + path, { agent, method, headers }, (response) => {
        text(response).then(
          (all) => done(Object.assign(response, { json: JSON.parse(all) })),
          failed,
        );
      })
        .on('error', failed)
        .end(body && JSON.stringify(body));
    });

  await hr('slow');
  await send(quiet, 'GET', '/health');
  const sent = leave();
  const answer = send(busy, 'POST', '/requests', sent);
  await new Promise((done) => setTimeout(done, 300));
  const stopped = stop(app);
  // On its way at that very moment, on a connection that nobody was using.
  const late = await send(quiet, 'GET', '/health');
  expect(late.json).toEqual({ ok: true });
  expect(late.headers.connection).toBe('close');
  // The HR system took too long. That is known here only because nobody cut the request off.
  expect((await answer).json.status).toBe('UNCLEAR');
  expect((await answer).headers.connection).toBe('close');
  const last = await send(busy, 'GET', `/requests/${sent.id}`);
  expect(last.json.id).toBe(sent.id);
  expect(last.headers.connection).toBe('close');
  await stopped;
  await expect(send(busy, 'GET', '/health')).rejects.toThrow('ECONNREFUSED');
}, 15_000);

it('serves the page', async () => {
  const response = await fetch(base);
  expect(await response.text()).toContain('Spent Once');
});
