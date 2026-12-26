// Switches the HR system off and waits for the alarm, then on again and waits for the all clear.
//
//   ALARM_URL=http://host.docker.internal:9009 docker compose --env-file alarm/on.env up --detach
//   node alarm/check.mjs [--picture=dashboard.png]
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { heard } from './somebody.mjs';

const APP = 'http://localhost:3000';
const GRAFANA = 'http://localhost:3001';
const SILENT = "The HR system doesn't answer";
const PERSON = 'A person has to look';

async function json(address, body) {
  const response = await fetch(address, {
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
    headers: { 'content-type': 'application/json' },
  });
  if (!response.ok) throw new Error(`${address}: ${response.status}`);
  return response.json();
}
const hr = (mode) => json(`${APP}/demo-hr/mode`, { mode });
const ask = (startDate) =>
  json(`${APP}/requests`, {
    id: randomUUID(),
    employeeId: 'amir',
    locationId: 'lahore',
    startDate,
    endDate: startDate,
    days: 1,
  });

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
const alarm = (name, status) => () =>
  heard[name]?.status === status && heard[name];

await until('the app answers', 120, () => json(`${APP}/sync`, {}));
await until('both alarms are read and find their numbers', 180, async () => {
  const { data } = await json(`${GRAFANA}/api/prometheus/grafana/api/v1/rules`);
  const rules = data.groups.flatMap(({ rules }) => rules);
  return (
    rules.length === 2 &&
    // A broken rule keeps quiet, just like one with nothing to say.
    rules.every(({ health, state }) => health === 'ok' && state === 'inactive')
  );
});

console.log(
  '\nThe HR system books one day, but its answer gets lost. Then it is off.',
);
await hr('hangs-up');
const lost = await ask('2027-03-01');
assert.equal(lost.status, 'UNCLEAR');
await hr('down');
const { text } = await until(`alarm: ${SILENT}`, 180, alarm(SILENT, 'firing'));
assert.match(text, /^1 person waits for an answer, the first for 1m \d+/);

console.log(
  '\nFrom the alarm to the line in the log, and from there to the booking.',
);
const loki = `${GRAFANA}/api/datasources/proxy/uid/loki/loki/api/v1/query_range`;
const tempo = `${GRAFANA}/api/datasources/proxy/uid/tempo/api`;
const query = encodeURIComponent(
  `{service_name="spent-once"} |= "No clear answer for ${lost.id}"`,
);
const lines = await until('two lines with the id of a trace', 60, async () => {
  const { data } = await json(`${loki}?query=${query}&direction=forward`);
  const traces = data.result.map(({ stream }) => stream.trace_id);
  return new Set(traces).size > 1 && data.result;
});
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
const everyTry = encodeURIComponent(`{ span.leave_request.id = "${lost.id}" }`);
await until(
  'one search finds the first try and the later ones',
  60,
  async () => {
    const { traces } = await json(`${tempo}/search?q=${everyTry}`);
    return traces?.length > 1;
  },
);

const picture = process.argv[2]?.split('=')[1];
if (picture) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1280, height: 1040 },
    deviceScaleFactor: 1.5,
  });
  await page.goto(`${GRAFANA}/d/spent-once?kiosk&theme=light&from=now-5m`);
  await page.getByText('People waiting').waitFor();
  await sleep(5000);
  await page.screenshot({ path: picture });
  await browser.close();
}

console.log('\nOnce only: the app itself stops while the alarm is on.');
const { execSync } = await import('node:child_process');
const compose = (what) => execSync(`docker compose --env-file alarm/on.env ${what}`, { stdio: 'pipe' });
compose('stop app');
for (let minute = 1; minute <= 8; minute++) {
  await sleep(60_000);
  const { data } = await json(`${GRAFANA}/api/prometheus/grafana/api/v1/rules`);
  console.log(`        minute ${minute}: ` + data.groups.flatMap(({ rules }) => rules).map((r) => `${r.name} ${r.state} ${r.health} ${JSON.stringify(r.alerts?.map((a) => a.state))}`).join(' | ') + ` | heard: ${heard[SILENT].status}`);
}
assert.equal(heard[SILENT].status, 'firing');
compose('start app');
await until('the app answers again', 60, () => json(`${APP}/sync`, {}));

console.log('\nThe HR system is on again.');
await hr('answers');
await until('all clear, nobody did anything', 120, alarm(SILENT, 'resolved'));
assert.equal((await json(`${APP}/requests/${lost.id}`)).status, 'APPROVED');
const booked = await json(`${APP}/demo-hr/state`);
assert.equal(booked.bookings.length, 1);
assert.equal(booked.balances[0].days, 11);
const here = await json(`${APP}/balances?employeeId=amir`);
console.log(`        the day is taken once: ${JSON.stringify(here)}`);

console.log('\nOff again, and this time for an hour.');
await hr('down');
const old = await ask('2027-03-02');
await json(`${APP}/demo-hr/hour`, {});
const person = await until(`alarm: ${PERSON}`, 120, alarm(PERSON, 'firing'));
assert.match(person.text, /^No answer for over an hour: 1 request, .*1 person/);
await hr('answers');
// By itself this comes once an hour.
await json(`${APP}/requests/settle`, {});
await until('all clear', 120, alarm(PERSON, 'resolved'));
assert.equal((await json(`${APP}/requests/${old.id}`)).status, 'APPROVED');
process.exit();
