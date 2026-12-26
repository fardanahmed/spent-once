// The pretend HR system on its own, so it still knows what it booked when a copy of the service is killed.
import { createServer } from 'node:http';
import { json } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';

const balances = Array.from({ length: 400 }, (_, i) => ({
  employeeId: `person-${i + 1}`,
  locationId: 'lahore',
  days: 12,
}));
const booked = new Set();
const asked = new Map(); // How often, by reference.
const onTheWay = new Map(); // Not answered yet, by reference.
let atOnce = 0;

function book({ reference, employeeId, days }) {
  // The one thing an HR system has to do: book each reference only once.
  if (booked.has(reference)) return;
  const row = balances.find((person) => person.employeeId === employeeId);
  if (!row) return 'No such person.';
  if (row.days < days) return `Only ${row.days} days left.`;
  row.days -= days;
  booked.add(reference);
}

createServer(async (request, response) => {
  const answer = (status, body) =>
    response
      .writeHead(status, { 'content-type': 'application/json' })
      .end(JSON.stringify(body));
  if (request.url === '/balances') return answer(200, balances);
  if (request.url === '/state')
    return answer(200, {
      balances,
      booked: [...booked],
      asked: [...asked],
      atOnce,
    });

  const booking = await json(request);
  const { reference } = booking;
  const others = onTheWay.get(reference) ?? 0;
  if (others) atOnce++;
  onTheWay.set(reference, others + 1);
  asked.set(reference, (asked.get(reference) ?? 0) + 1);
  const reason = book(booking);
  // The days are booked, the answer takes a moment. Whoever is killed in between never hears it.
  await sleep(200 + Math.random() * 1000);
  onTheWay.set(reference, onTheWay.get(reference) - 1);
  return reason
    ? answer(422, { booked: false, reason })
    : answer(201, { booked: true });
}).listen(3000);
process.once('SIGTERM', () => process.exit());
