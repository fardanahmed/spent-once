import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { DataSource } from 'typeorm';

process.env.DATABASE_FILE = ':memory:';
import { AppModule } from '../src/app.module';
import { RequestsService } from '../src/requests/requests.service';
import { configure } from '../src/main';

let app: NestExpressApplication;
let base: string;

beforeEach(async () => {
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
  startDate: '2027-03-01',
  endDate: '2027-03-02',
  days: 2,
  ...over,
});
const hrBook = async () => (await call('/demo-hr/state')).body;
const available = async (employeeId = 'amir') =>
  (await call(`/balances?employeeId=${employeeId}`)).body[0];

describe('a normal day', () => {
  it('approves, and both books show the same days', async () => {
    const { status, body } = await post('/requests', leave());
    expect(status).toBe(201);
    expect(body).toMatchObject({ status: 'APPROVED', tries: 1, reason: null });
    expect(await available()).toMatchObject({ available: 10, waiting: 0 });
    expect((await hrBook()).balances[0].days).toBe(10);
  });

  it('passes on the reason when the HR system says no', async () => {
    const { body } = await post(
      '/requests',
      leave({ employeeId: 'sana', endDate: '2027-03-09', days: 5 }),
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
    expect(body.status).toBe('UNCLEAR');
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
    const second = leave({ startDate: '2027-04-01', endDate: '2027-04-02' });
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
      endDate: '2027-03-09',
      days: 5,
    });
    await post('/requests', sent);
    await hr('answers');
    await post('/requests/settle');
    expect((await call(`/requests/${sent.id}`)).body.status).toBe('REJECTED');
    expect((await available('sana')).waiting).toBe(0);
  });

  it('picks up a request that a crash left behind', async () => {
    const id = randomUUID();
    await app.get(DataSource).query(
      `INSERT INTO requests (id, employeeId, locationId, startDate, endDate, days, createdAt)
       VALUES (?, 'amir', 'lahore', '2027-03-01', '2027-03-01', 1, ?)`,
      [id, Date.now() - 300_000],
    );
    await app.get(RequestsService).settleOpen();
    expect((await call(`/requests/${id}`)).body.status).toBe('APPROVED');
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
  ])('does not guess when the answer is %s', async (_, code, text) => {
    const strange: Server = createServer((_req, res) =>
      res.writeHead(code).end(text),
    );
    await new Promise<void>((done) => strange.listen(0, '127.0.0.1', done));
    const { port } = strange.address() as AddressInfo;
    process.env.HR_URL = `http://127.0.0.1:${port}`;
    try {
      expect((await post('/requests', leave())).body.status).toBe('UNCLEAR');
      expect((await post('/sync')).body.ok).toBe(false);
    } finally {
      strange.closeAllConnections();
      strange.close();
    }
  });
});

it('never says that less than nothing is left', async () => {
  await hr('down');
  for (const month of ['03', '04', '05']) {
    await post(
      '/requests',
      leave({
        startDate: `2027-${month}-01`,
        endDate: `2027-${month}-05`,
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
  /** A stand-in for the HR system. `answer` gets the reference or, for balances, nothing. */
  async function withHr(
    answer: (reference?: string) => unknown,
    run: () => Promise<void>,
  ) {
    const odd = createServer((req, res) => {
      let text = '';
      req.on('data', (part) => (text += part));
      req.on('end', () => {
        const body = text && (JSON.parse(text) as { reference: string });
        const reply = answer(body ? body.reference : undefined);
        if (reply === undefined) return res.writeHead(500).end();
        res.end(JSON.stringify(reply));
      });
    });
    await new Promise<void>((done) => odd.listen(0, '127.0.0.1', done));
    const { port } = odd.address() as AddressInfo;
    process.env.HR_URL = `http://127.0.0.1:${port}/`;
    try {
      await run();
    } finally {
      odd.closeAllConnections();
      odd.close();
    }
  }

  it('one request it never answers does not hold up the others', async () => {
    await hr('down');
    const stuck = leave();
    const fine = leave({ startDate: '2027-04-01', endDate: '2027-04-02' });
    await post('/requests', stuck);
    await post('/requests', fine);
    await withHr(
      (reference) =>
        reference === stuck.id ? undefined : { booked: true, reason: null },
      async () => {
        await post('/requests/settle');
        await post('/requests/settle');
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
      endDate: '2027-03-09',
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
    ['no id', { id: undefined }],
    ['an id that is not a UUID', { id: '1' }],
    ['no name', { employeeId: '' }],
    ['30 February', { startDate: '2027-02-30' }],
    ['a time in the date', { startDate: '2027-03-01T00:00:00Z' }],
    ['an end before the start', { endDate: '2027-02-01' }],
    ['more days than the calendar has', { days: 3 }],
    ['a third of a day', { days: 0.33 }],
    ['zero days', { days: 0 }],
    ['days as text', { days: '2' }],
    ['a field we do not know', { status: 'APPROVED' }],
  ])('refuses %s', async (_, over) => {
    expect((await post('/requests', leave(over))).status).toBe(400);
    expect((await call('/requests')).body).toHaveLength(0);
  });

  it('takes half a day', async () => {
    const half = leave({ endDate: '2027-03-01', days: 0.5 });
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
    const wanted = { employeeId: 'sana', endDate: '2027-03-09' };
    await post('/requests', leave({ ...wanted, days: 5 }));
    const second = await post('/requests', leave({ ...wanted, days: 4 }));
    expect(second.body.status).toBe('APPROVED');
  });

  it('lists the newest request first', async () => {
    const first = leave();
    const second = leave({ startDate: '2027-04-01', endDate: '2027-04-02' });
    await post('/requests', first);
    await post('/requests', second);
    const { body } = await call('/requests');
    expect(body.map((r: any) => r.id)).toEqual([second.id, first.id]);
    expect((await call('/requests?employeeId=sana')).body).toEqual([]);
  });

  it.each(['?employeeId=amir&employeeId=sana', '?employeeid=amir'])(
    'refuses the filter %s instead of showing everybody',
    async (filter) => {
      expect((await call(`/requests${filter}`)).status).toBe(400);
      expect((await call(`/balances${filter}`)).status).toBe(400);
    },
  );

  it('answers 404 for a request nobody made', async () => {
    expect((await call(`/requests/${randomUUID()}`)).status).toBe(404);
  });
});

it('serves the page', async () => {
  const response = await fetch(base);
  expect(await response.text()).toContain('Spent Once');
});
