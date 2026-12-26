const $ = (id) => document.getElementById(id);
const tool = document.querySelector('.tool');
const DAY = 86_400_000;
const LOST = {
  'hangs-up': 'The HR system booked, then stopped answering',
  slow: 'The HR system booked, then answered too late',
};
const SIDE = {
  PENDING: 'held',
  UNCLEAR: 'held',
  APPROVED: 'approved',
  REJECTED: 'refused',
};
const STAMP = { APPROVED: 'Approved', REJECTED: 'Turned down' };

const title = (text) => text[0].toUpperCase() + text.slice(1);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const times = (n) => (n === 1 ? 'once' : `${n} times`);
const personOf = ({ employeeId, locationId }) => `${employeeId} ${locationId}`;

let state; // What the service and the HR system said last.
let request; // The one on the ticket. Without one the form is there.
let sent = 1; // How often this page has sent it. The service does not count that.
let failure; // What the HR system did when it was asked last.
let playing = false; // The story plays by itself. Whatever the visitor presses ends it.
let turn = 0;
let step; // The part of the play that is under way.

// Not crypto.randomUUID: browsers leave that out when a page is opened over http in the home network.
function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // The two marks that make 16 random bytes a version 4 UUID.
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

async function call(path, body) {
  const response = await fetch(
    path,
    body && {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  const answer = await response.json();
  if (!response.ok) throw new Error([answer.message].flat()[0]);
  return answer;
}

/** `quiet`: the ticket shows it already, so only a screen reader needs the words. */
function say(text, quiet = false) {
  $('message').textContent = text;
  $('message').classList.toggle('quiet', quiet);
  $('why').hidden =
    quiet ||
    request?.status !== 'UNCLEAR' ||
    request.needsPerson ||
    failure === 'down';
}

const make = (tag, text) =>
  Object.assign(document.createElement(tag), { textContent: text });

/** "28 29 Dec" for two days in a row, "28 Dec to 15 Jan" for more. */
function dates({ startDate, endDate }) {
  const [from, to] = [startDate, endDate].map((day) => new Date(day));
  const day = (date) => make('b', date.getUTCDate());
  const month = (date) =>
    make(
      'span',
      date.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }),
    );
  if (startDate === endDate) return [day(from), month(from)];
  if (from.getUTCMonth() !== to.getUTCMonth() || to - from > 300 * DAY)
    return [day(from), month(from), make('span', 'to'), day(to), month(to)];
  return to - from === DAY
    ? [day(from), day(to), month(to)]
    : [day(from), make('span', 'to'), day(to), month(to)];
}

const number = () => request.id.slice(0, 4).toUpperCase();

function drawTicket() {
  const name = title(request.employeeId);
  for (const half of document.querySelectorAll('.ours, .theirs')) {
    half.querySelector('.number').textContent = `Request ${number()}`;
    const row = half.querySelector('.days');
    row.replaceChildren(...dates(request).flatMap((part) => [part, ' ']));
    row.classList.toggle('long', row.children.length > 3);
    half.querySelector('.who').textContent =
      `${name}’s request, ${plural(request.days, 'day')}`;
  }
  const waiting = SIDE[request.status] === 'held' && sent > 1;
  $('sent').replaceChildren(
    `${waiting ? 'No answer, so ' : ''}${name} sent it `,
    make('b', sent),
    sent === 1 ? ' time' : ' times',
  );
}

function draw() {
  const { balances, hr } = state;
  const person = request ? personOf(request) : $('who').value;
  const mine = (row) => personOf(row) === person;
  const ours = balances.find(mine);
  const theirs = hr.balances.find(mine);
  if (!ours || !theirs) return;
  const bookings = hr.bookings.filter(mine);
  const total = bookings.reduce((sum, { days }) => sum + days, theirs.days);
  const booked = bookings.some(({ reference }) => reference === request?.id);

  // Whole: a request that is on its way, so nothing went wrong yet.
  const side = request ? (SIDE[request.status] ?? 'whole') : 'none';
  tool.dataset.ours = side;
  tool.dataset.theirs = booked || side === 'whole' ? 'booked' : 'none';
  if (request) drawTicket();
  const [ourStamp, theirStamp] = document.querySelectorAll('.stamp');
  ourStamp.textContent = STAMP[request?.status] ?? '';
  theirStamp.textContent = booked ? 'Booked' : '';
  $('booked').replaceChildren(...(booked ? [make('b', 1), ' booking'] : []));
  $('line').textContent =
    side === 'refused'
      ? 'The HR system said no'
      : ((booked ? LOST[failure] : null) ?? 'No connection to the HR system');

  $('ours-left').textContent = ours.available;
  $('hr-left').textContent = theirs.days;
  for (const all of document.querySelectorAll('.total'))
    all.textContent = total;
  $('ours-note').textContent = ours.waiting
    ? `${ours.waiting} ${ours.waiting === 1 ? 'is' : 'are'} set aside until the answer comes.`
    : ours.available === theirs.days
      ? 'Both sides agree.'
      : 'Updated by the next sync.';
  $('hr-note').textContent =
    booked || side === 'whole'
      ? ''
      : `${bookings.length ? plural(bookings.length, 'booking') : 'No bookings'}.`;

  document.querySelector(`[name=mode][value=${hr.mode}]`).checked = true;
  // What the HR system does is chosen before the leave, so with a form it stands above it.
  const ticket = document.querySelector('.ticket');
  const choicesFirst = ticket.previousElementSibling === $('choices');
  if (side === 'none' && !choicesFirst) ticket.before($('choices'));
  if (side !== 'none' && choicesFirst) ticket.after($('choices'));
  $('choices').querySelector('summary').hidden = side === 'none';
  if (side === 'none') $('choices').open = true;
  document.querySelector('.place').textContent = request?.needsPerson
    ? 'Needs a person'
    : 'No answer yet';
  $('hour').hidden = side !== 'held' || request.needsPerson;
  $('settle').hidden = side !== 'held';
  $('again').hidden = side === 'none' || side === 'refused';
  $('other').hidden = $('next').hidden = side === 'none';
  $('next').textContent =
    side === 'held' || side === 'whole'
      ? 'Let the HR system answer'
      : canPlay()
        ? 'Play it again'
        : 'Ask for other leave';
  $('why').lastElementChild.textContent =
    `Asked ${times(request?.tries)}. We don’t know if it was booked, so we keep asking.`;
}

async function refresh() {
  const [balances, hr, requests] = await Promise.all([
    call('/balances'),
    call('/demo-hr/state'),
    call('/requests'),
  ]);
  state = { balances, hr, requests };
  if (!$('who').options.length) {
    for (const row of balances)
      $('who').add(
        new Option(
          `${title(row.employeeId)}, ${title(row.locationId)}`,
          personOf(row),
        ),
      );
    $('who').value = 'amir lahore';
  }
  const { status, tries, needsPerson } = request ?? {};
  request = requests.find(({ id }) => id === request?.id) ?? request;
  if (request?.tries !== tries) failure = hr.mode;
  draw();
  if (request?.status !== status || request?.needsPerson !== needsPerson)
    say(...news());
}

/** What there is to say when the request has a new state. */
function news() {
  const { status, tries, reason } = request;
  if (status === 'REJECTED') return [`Turned down: ${reason}`];
  if (request.needsPerson)
    return [
      `Needs a person: no answer for over an hour. The days stay held. Look up request ${number()} in the HR system, or ask it again when it works.`,
    ];
  if (status === 'PENDING') return ['Waiting for the HR system.'];
  if (status === 'UNCLEAR')
    return [
      failure === 'down'
        ? `The HR system is down. The ${request.days === 1 ? 'day is' : `${request.days} days are`} held, and Spent Once keeps asking.`
        : 'The answer got lost. The days are held here until the HR system says what it did.',
      playing,
    ];
  return [
    tries === 1
      ? 'Approved. Booked at the first try.'
      : `The HR system answered, so the request is approved. Sent ${times(sent)}, booked once.`,
    // On a phone the words stand above the ticket and would push it down.
    matchMedia('(max-width: 40em)').matches,
  ];
}

const submit = ({ id, employeeId, locationId, startDate, endDate, days }) =>
  call('/requests', { id, employeeId, locationId, startDate, endDate, days });
const setMode = (mode) => call('/demo-hr/mode', { mode });

async function sendAgain() {
  await submit(request);
  sent++;
  await refresh();
  if (!still())
    $('sent')
      .closest('.half')
      .animate(
        { transform: ['none', 'translateX(0.9rem)', 'none'] },
        { duration: 160, easing: 'ease-out' },
      );
  const booked = tool.dataset.theirs === 'booked' ? '1 booking' : 'no booking';
  say(
    `${title(request.employeeId)} sent the request ${times(sent)}. There is ${booked}.`,
    true,
  );
}

async function settle() {
  await call('/requests/settle', {});
  await refresh();
  if (request.status === 'UNCLEAR')
    say('Still no answer. Set the HR system to “Answers” and try again.');
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const pause = (ms) =>
  still() || new Promise((resolve) => setTimeout(resolve, ms));
const canPlay = () =>
  state.balances.find((row) => personOf(row) === 'amir lahore')?.available >= 2;

/** The first press. Until then nothing is asked for, because in the demo that is a big download. */
async function start() {
  say('Starting the service.', true);
  await refresh();
  // Shorter words in the same room, so the ticket stays where it is.
  const { height } = $('what').getBoundingClientRect();
  $('what').style.minHeight = `${height}px`;
  $('what').replaceChildren(
    make('b', 'The demo is running.'),
    ' What you see now is the real app.',
  );
  $('choices').hidden = false;
  // The service asks again by itself every 30 seconds. Show it when it does.
  setInterval(
    () =>
      playing ||
      document.querySelector('button:disabled') ||
      refresh().catch(() => {}),
    5000,
  );
}

function playOrAsk() {
  if (canPlay()) play().catch(fail);
  else $('other').onclick();
}

/** The ticket tears, the answer gets lost, and Amir sends the request three more times. */
async function play() {
  const mine = ++turn;
  playing = true;
  request = amirs();
  sent = 1;
  draw();
  say('');
  step = setMode('hangs-up').then(() => submit(request));
  await Promise.all([step, pause(800)]);
  if (turn !== mine) return;
  await (step = refresh());
  for (const ms of [1500, 800, 800]) {
    await pause(ms);
    if (turn !== mine) return;
    await (step = sendAgain());
  }
  if (turn === mine) playing = false;
}

function fail(error) {
  playing = false;
  say(
    error instanceof TypeError
      ? 'The service does not answer. Is it still running?'
      : error.message,
  );
}

async function run(action) {
  const pressed = document.activeElement;
  turn++;
  playing = false;
  setButtons(false);
  try {
    await Promise.allSettled([step]);
    await action();
  } catch (error) {
    fail(error);
  }
  setButtons(true);
  // A button that was switched off loses the keyboard. Give it back.
  if (pressed.getClientRects().length) pressed.focus();
  else $('message').focus();
}

function setButtons(on) {
  for (const button of document.querySelectorAll('button, fieldset'))
    button.disabled = !on;
}

$('next').onclick = () => {
  if (!state) void run(start).then(() => state && playOrAsk());
  else if (playing || tool.dataset.ours === 'held')
    void run(async () => {
      await setMode('answers');
      await settle();
    });
  else playOrAsk();
};
$('again').onclick = () => run(sendAgain);
$('settle').onclick = () => run(settle);
$('hour').onclick = () =>
  run(async () => {
    await call('/demo-hr/hour', {});
    await refresh();
  });
$('modes').onchange = ({ target }) =>
  run(async () => {
    await setMode(target.value);
    await refresh();
  });
$('who').onchange = draw;

$('other').onclick = () =>
  run(async () => {
    request = undefined;
    fill(nextDates($('who').value.split(' ')[0]));
    await refresh();
    $('choices').open = true;
    say('Make the HR system fail if you like, then ask for leave.');
  }).then(() => document.querySelector('[name=mode]:checked').focus());

$('ask').onsubmit = (event) => {
  event.preventDefault();
  const [employeeId, locationId] = $('who').value.split(' ');
  void run(async () => {
    // The id is made here, before the first send. That is what makes a repeat recognisable.
    const wanted = {
      id: newId(),
      employeeId,
      locationId,
      startDate: $('start').value,
      endDate: $('end').value,
      days: $('days').valueAsNumber,
    };
    await submit(wanted);
    request = wanted;
    sent = 1;
    await refresh();
  });
};

/** The next two working days this person has not asked for yet. */
function nextDates(person) {
  // Today on the calendar on the wall here, not in Greenwich. Swedish dates are YYYY-MM-DD.
  const today = new Date().toLocaleDateString('sv');
  const taken = (state?.requests ?? [])
    .filter((one) => one.employeeId === person && one.status !== 'REJECTED')
    .map(({ endDate }) => endDate);
  let first = Date.parse([today, ...taken].sort().at(-1)) + DAY;
  while ([0, 5, 6].includes(new Date(first).getUTCDay())) first += DAY;
  const iso = (time) => new Date(time).toISOString().slice(0, 10);
  return { startDate: iso(first), endDate: iso(first + DAY), days: 2 };
}

/** Monday to Friday. Only a proposal: holidays and half days are for the person to know. */
function workingDays(first, last) {
  let days = 0;
  for (let day = Date.parse(first); day <= Date.parse(last); day += DAY)
    if (new Date(day).getUTCDay() % 6) days++;
  return days;
}

const amirs = () => ({
  id: newId(),
  employeeId: 'amir',
  locationId: 'lahore',
  ...nextDates('amir'),
});

function fill({ startDate, endDate, days }) {
  $('start').value = startDate;
  $('end').value = endDate;
  $('days').value = days;
}

// Wide enough for any real leave. It is here for slips like 2072 or 20277. The service takes the same days.
const year = new Date().getFullYear();
for (const id of ['start', 'end']) {
  $(id).min = `${year - 1}-01-01`;
  $(id).max = `${year + 5}-12-31`;
}

$('start').oninput = $('end').oninput = () => {
  if (!$('start').validity.valid || !$('end').validity.valid) return;
  const days = workingDays($('start').value, $('end').value);
  if (days) $('days').value = days;
};

// The page opens with the end of the story, so nobody has to press anything to see it.
request = { ...amirs(), status: 'UNCLEAR' };
sent = 4;
drawTicket();
$('next').disabled = false;
