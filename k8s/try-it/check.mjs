// Two copies of the service, and every few seconds one of them is killed while people ask for leave.
// Then a rolling update, while they go on asking. At the end, what Spent Once has saved and what the
// HR system has booked have to be the same days.
//
//   node k8s/try-it/check.mjs
//
// To see it fail, take `if (!answered.has(reference))` out of hr.mjs. Then the HR system books some days twice.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const APP = 'http://localhost:3000';
const PEOPLE = 40; // The HR system knows 400, so this can run ten times on one cluster.
const WHILE_KILLING = 10; // Requests of each person, one day each. They have 12 days, so two are refused.
const WHILE_UPDATING = 4;

const run = async (command, ...args) =>
  (await promisify(execFile)(command, args, { maxBuffer: 1e8 })).stdout.trim();
const kubectl = (...args) => run('kubectl', ...args);
const onNode = (...args) =>
  run('docker', 'exec', 'spent-once-control-plane', ...args);
const hrState = async () =>
  JSON.parse(
    await kubectl(
      ...'exec deployment/hr -- wget -qO- http://localhost:3000/state'.split(
        ' ',
      ),
    ),
  );
const seconds = (since) => Math.round((Date.now() - since) / 1000);

async function call(path, body) {
  const response = await fetch(APP + path, {
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok)
    throw Object.assign(new Error(`${path}: ${response.status}`), {
      final: response.status < 500,
    });
  return response.json();
}

/** Like a page that lost the line: sends the same request again, with the same id. */
async function insist(path, body, lost) {
  for (const start = Date.now(); ; ) {
    try {
      return await call(path, body);
    } catch (error) {
      if (error.final || seconds(start) > 60) throw error;
      lost?.push(body.id);
      await sleep(500);
    }
  }
}

/** Kubernetes gives time to finish when it stops a copy. This gives none, like a power cut. */
async function killOne() {
  const { items } = JSON.parse(
    await kubectl('get', 'pods', '-l', 'app=spent-once', '-o', 'json'),
  );
  const ready = items.filter(
    ({ metadata, status }) =>
      !metadata.deletionTimestamp &&
      status.conditions?.some((c) => c.type === 'Ready' && c.status === 'True'),
  );
  if (!ready.length) return false;
  const { name } = ready[Math.floor(Math.random() * ready.length)].metadata;
  const container = await onNode(
    ...`crictl ps -q --label io.kubernetes.pod.name=${name}`.split(' '),
  );
  const { info } = JSON.parse(await onNode('crictl', 'inspect', container));
  await onNode('kill', '-9', String(info.pid));
  // The next copy comes at once, and not after a pause that grows with every crash.
  await kubectl('delete', 'pod', name, '--force', '--grace-period=0');
  return true;
}

/** Replaces both copies, and says how few were ready at any moment. */
async function update() {
  const start = Date.now();
  let updating = true;
  let fewest = Infinity;
  await kubectl('rollout', 'restart', 'deployment/spent-once');
  const looking = (async () => {
    while (updating) {
      const ready = await kubectl(
        ...'get deployment/spent-once -o jsonpath={.status.availableReplicas}'.split(
          ' ',
        ),
      );
      fewest = Math.min(fewest, Number(ready || 0));
    }
  })();
  await kubectl('rollout', 'status', 'deployment/spent-once', '--timeout=2m');
  const took = seconds(start);
  updating = false;
  await looking;
  return { took, fewest };
}

// The service takes leave from last year to five years ahead.
const next = new Date().getFullYear() + 1;

/** Everybody asks for one day after the other, with a pause in between. */
const asking = (people, from, count, pause, lost) =>
  Promise.all(
    people.map(async ({ employeeId, locationId }) => {
      for (let i = from; i < from + count; i++) {
        await sleep(Math.random() * pause);
        const day = `${next}-03-${String(i + 1).padStart(2, '0')}`;
        const id = randomUUID();
        const request = {
          id,
          employeeId,
          locationId,
          startDate: day,
          endDate: day,
          days: 1,
        };
        await insist('/requests', request, lost);
      }
    }),
  );

const wrong = [];
await kubectl('rollout', 'status', 'deployment/spent-once', '--timeout=2m');
const before = await hrState();
const people = before.balances
  .filter(({ days }) => days === 12)
  .slice(0, PEOPLE);
assert.equal(people.length, PEOPLE, 'The HR system knows no more people.');

const lost = [];
let kills = 0;
let busy = true;
const asked = asking(people, 0, WHILE_KILLING, 4000, lost).finally(
  () => (busy = false),
);
while (busy) {
  await sleep(4000);
  if (busy && (await killOne())) kills++;
}
await asked;

await kubectl('rollout', 'status', 'deployment/spent-once', '--timeout=2m');
const lostInUpdate = [];
let updated = false;
const more = asking(
  people,
  WHILE_KILLING,
  WHILE_UPDATING,
  10_000,
  lostInUpdate,
).then(() => updated);
const { took, fewest } = await update();
updated = true;
assert(
  await more,
  'The update was still going on when the last request was sent.',
);

// The ones that a kill left behind are asked about again within a minute and a half.
const start = Date.now();
const here = new Map();
for (let open = people; open.length; ) {
  for (const { employeeId } of open)
    here.set(employeeId, await insist(`/requests?employeeId=${employeeId}`));
  open = open.filter(({ employeeId }) =>
    here.get(employeeId).some(({ status }) => /PENDING|UNCLEAR/.test(status)),
  );
  if (open.length && seconds(start) > 180) {
    wrong.push(`${open.length} people still have no answer.`);
    break;
  }
  if (open.length) await sleep(2000);
}
const waited = seconds(start);

await insist('/sync', {});
const shown = await insist('/balances');
const after = await hrState();
const left = (rows, { employeeId }) =>
  rows.find((row) => row.employeeId === employeeId);
for (const person of people) {
  const requests = here.get(person.employeeId);
  const approved = requests.filter(({ status }) => status === 'APPROVED');
  const days = left(after.balances, person).days;
  const says = (text) => wrong.push(`${person.employeeId}: ${text}`);
  if (requests.length !== WHILE_KILLING + WHILE_UPDATING)
    says(`${requests.length} requests here`);
  if (approved.length !== person.days - days)
    says(
      `${approved.length} days here, ${person.days - days} at the HR system`,
    );
  if (approved.some(({ id }) => !after.booked.includes(id)))
    says('a day that the HR system never booked');
  if (left(shown, person).available !== days)
    says(
      `shows ${left(shown, person).available} days left, the HR system ${days}`,
    );
}

const mine = new Set([...here.values()].flat().map(({ id }) => id));
const again = after.asked.filter(
  ([id, times]) => mine.has(id) && times > 1,
).length;
const approved = [...here.values()]
  .flat()
  .filter(({ status }) => status === 'APPROVED').length;
console.log(
  `${mine.size} requests, ${approved} approved, ${mine.size - approved} refused.\n` +
    `  ${kills} copies killed, ${lost.length} times a sender lost the line and sent again.\n` +
    `  Update in ${took} s, never fewer than ${fewest} copies, ${lostInUpdate.length} lines lost.\n` +
    `  Last answer ${waited} s after the last request. ${again} bookings were asked about more than once,` +
    ` ${after.atOnce - before.atOnce} times while an earlier call was still on its way.`,
);
if (fewest < 2) wrong.push(`Only ${fewest} copies during the update.`);
if (lostInUpdate.length)
  wrong.push(`${lostInUpdate.length} lines lost during the update.`);
if (!kills || !lost.length || !again)
  wrong.push('No kill hit a request on its way, so this shows nothing.');
if (wrong.length) {
  console.log(
    `\nWRONG, ${wrong.length} times:\n${wrong.slice(0, 20).join('\n')}`,
  );
  process.exit(1);
}
console.log(
  '\nEvery request has an answer, and for everybody the HR system has booked the same days as Spent Once.',
);
