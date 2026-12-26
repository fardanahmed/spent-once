// Switches the HR system off and waits for the alarm, then on again and waits for the all clear.
//
//   docker compose --env-file alarm/on.env down
//   docker compose --env-file alarm/on.env up --build --detach
//   node alarm/check.mjs [minutes | hour] [--picture=dashboard.png]
//
// Two stories, and without a name both. Neither needs the other, so CI tells them on two machines at the same time.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const APP = 'http://localhost:3000';
const GRAFANA = 'http://localhost:3001';
const UNCLEAR = 'No clear answer from the HR system';
const PERSON = 'A person has to look';

/** The line that a visitor sees, or nothing yet. */
const line = (start) => () =>
  execFileSync(
    'docker',
    'compose --env-file alarm/on.env logs --no-log-prefix somebody'.split(' '),
    { encoding: 'utf8' },
  )
    .split('\n')
    .find((text) => text.startsWith(start));

async function json(address, body) {
  const response = await fetch(address, {
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
    headers: { 'content-type': 'application/json' },
  });
  if (!response.ok) throw new Error(`${address}: ${response.status}`);
  return response.json();
}
const hr = (mode) => json(`${APP}/demo-hr/mode`, { mode });
// The service takes leave from last year to five years ahead.
const next = new Date().getFullYear() + 1;
const ask = (startDate) =>
  json(`${APP}/requests`, {
    id: randomUUID(),
    employeeId: 'amir',
    locationId: 'lahore',
    startDate,
    endDate: startDate,
    days: 1,
  });

const approved = (id) => async () =>
  (await json(`${APP}/requests/${id}`)).status === 'APPROVED';

/** Waits until `look` returns something, and says how long that took. */
async function until(what, seconds, look) {
  const start = Date.now();
  for (;;) {
    let last;
    try {
      const found = await look();
      if (found) {
        const took = Math.round((Date.now() - start) / 1000);
        console.log(`${String(took).padStart(4)} s  ${what}`);
        return found;
      }
    } catch (error) {
      last = error;
    }
    if (Date.now() - start > seconds * 1000)
      throw new Error(`Not within ${seconds} s: ${what}`, { cause: last });
    await sleep(1000);
  }
}

const {
  values: { picture },
  positionals: [only],
} = parseArgs({
  options: { picture: { type: 'string' } },
  allowPositionals: true,
});

await until('the app answers', 120, () => json(`${APP}/sync`, {}));
await until('both alarms are read, and both are quiet', 180, async () => {
  const { data } = await json(`${GRAFANA}/api/prometheus/grafana/api/v1/rules`);
  const rules = data.groups.flatMap(({ rules }) => rules);
  return rules.length === 2 && rules.every(({ state }) => state === 'inactive');
});

if (only !== 'hour') await minutes();
if (only !== 'minutes') await hour();

async function minutes() {
  console.log('\nOne lost answer.');
  await hr('hangs-up');
  const once = await ask(`${next}-02-01`);
  assert.equal(once.status, 'UNCLEAR');
  await hr('answers');
  await until('settled by the next try', 40, approved(once.id));

  console.log(
    '\nThe HR system books a day, the answer gets lost, and it stays off.',
  );
  await hr('hangs-up');
  const lost = await ask(`${next}-03-01`);
  assert.equal(lost.status, 'UNCLEAR');
  await hr('down');
  const text = await until('the first alarm', 240, line('ALARM'));
  console.log(`        ${text}`);
  // The first alarm of all, so the one lost answer before gave none.
  assert.match(
    text,
    /^ALARM: No clear answer from the HR system\. 1 person waits for an answer, the first for 2m \d+/,
  );

  console.log(
    '\nFrom the alarm to the line in the log, and from there to the booking.',
  );
  const loki = `${GRAFANA}/api/datasources/proxy/uid/loki/loki/api/v1/query_range`;
  const tempo = `${GRAFANA}/api/datasources/proxy/uid/tempo/api`;
  const query = encodeURIComponent(
    `{service_name="spent-once"} |= "No clear answer for ${lost.id}"`,
  );
  const lines = await until(
    'two lines with the id of a trace',
    60,
    async () => {
      const { data } = await json(`${loki}?query=${query}&direction=forward`);
      const traces = data.result.map(({ stream }) => stream.trace_id);
      return new Set(traces).size > 1 && data.result;
    },
  );
  const [first] = lines.toSorted((a, b) => a.values[0][0] - b.values[0][0]);
  await until(
    'its trace has the request, the call to the HR system and the database',
    60,
    async () => {
      const trace = JSON.stringify(
        await json(`${tempo}/traces/${first.stream.trace_id}`),
      );
      return ['http', 'nestjs-core', 'undici', 'pg'].every((from) =>
        trace.includes(`@opentelemetry/instrumentation-${from}"`),
      );
    },
  );
  const everyTry = encodeURIComponent(
    `{ span.leave_request.id = "${lost.id}" }`,
  );
  await until(
    'one search finds the first try and the later ones',
    60,
    async () => {
      const { traces } = await json(`${tempo}/search?q=${everyTry}`);
      return traces?.length > 1;
    },
  );

  if (picture) {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    const page = await browser.newPage({
      viewport: { width: 1280, height: 960 },
      deviceScaleFactor: 1.5,
    });
    await page.goto(`${GRAFANA}/d/spent-once?kiosk&theme=light&from=now-5m`);
    await page.getByText('People waiting').waitFor();
    await sleep(5000);
    await page.screenshot({ path: picture });
    await browser.close();
  }

  console.log('\nThe HR system is on again.');
  await hr('answers');
  await until(
    'all clear, nobody did anything',
    120,
    line(`All clear: ${UNCLEAR}`),
  );
  assert(await approved(lost.id)());
  const booked = await json(`${APP}/demo-hr/state`);
  assert.equal(booked.bookings.length, 2);
  assert.equal(booked.balances[0].days, 10);
  const here = await json(`${APP}/balances?employeeId=amir`);
  assert.equal(here[0].available, 10);
  console.log('        two days asked for, two days taken, here and there');
}

async function hour() {
  console.log('\nThe HR system is off for an hour.');
  await hr('down');
  const old = await ask(`${next}-03-02`);
  await json(`${APP}/demo-hr/hour`, {});
  // A second copy of the service, that asks the same HR system.
  execFileSync(
    'docker',
    'compose --env-file alarm/on.env run --detach --no-deps --name second --env HR_URL=http://app:3000/demo-hr app'.split(
      ' ',
    ),
  );
  const person = await until('the second alarm', 120, line(`ALARM: ${PERSON}`));
  console.log(`        ${person}`);
  assert.match(person, /No answer for over an hour: 1 request, .* 1 person/);
  const count = encodeURIComponent('count(leave_requests_need_person == 1)');
  await until('both copies say so, each for itself', 90, async () => {
    const { data } = await json(
      `${GRAFANA}/api/datasources/proxy/uid/prometheus/api/v1/query?query=${count}`,
    );
    return data.result[0]?.value[1] === '2';
  });
  // What it said last is still there for five minutes, and must not keep the alarm going.
  execFileSync('docker', ['kill', 'second']);
  await hr('answers');
  // By itself this comes once an hour.
  await json(`${APP}/requests/settle`, {});
  await until(
    'all clear, although one copy died before it could say so',
    160,
    line(`All clear: ${PERSON}`),
  );
  assert(await approved(old.id)());
}
