const $ = (id) => document.getElementById(id);
const START = { 'amir lahore': 12, 'sana lahore': 4, 'sana dubai': 9 };
const LINE = {
  answers: 'Connected',
  'hangs-up': 'Books, then hangs up',
  slow: 'Answers too late',
  down: 'No connection',
};
const STATUS = {
  APPROVED: 'Approved',
  REJECTED: 'Turned down',
  UNCLEAR: 'Not clear yet',
  PENDING: 'Sent',
};
const title = (text) => text[0].toUpperCase() + text.slice(1);
const days = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
const shortDate = (day) =>
  new Date(day).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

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

function boxes(element, left, waiting, total) {
  // More can be asked for than there is, as long as nobody answers.
  const held = Math.min(waiting, total - left);
  const row = [
    ['', left],
    ['waiting', held],
    ['spent', total - left - held],
  ].flatMap(([kind, n]) => [
    ...Array.from({ length: Math.floor(n) }, () => kind),
    ...(n % 1 ? [`half ${kind}`] : []),
  ]);
  element.replaceChildren(
    ...row.map((kind) =>
      Object.assign(document.createElement('i'), { className: kind }),
    ),
  );
}

let requests = [];
let shown;

async function refresh() {
  const [balances, hr, list] = await Promise.all([
    call('/balances'),
    call('/demo-hr/state'),
    call('/requests'),
  ]);
  // Nothing new: leave the page alone, somebody may be on one of its buttons.
  const now = JSON.stringify([balances, hr, list, $('who').value]);
  if (now === shown) return;
  shown = now;
  requests = list;
  if (!$('who').options.length) {
    for (const { employeeId, locationId } of balances) {
      $('who').add(
        new Option(
          `${title(employeeId)}, ${title(locationId)}`,
          `${employeeId} ${locationId}`,
        ),
      );
    }
    $('who').value = 'amir lahore';
  }
  const mine = (row) =>
    `${row.employeeId} ${row.locationId}` === $('who').value;
  const ours = balances.find(mine);
  const theirs = hr.balances.find(mine);
  if (!ours || !theirs) return;

  $('ours-left').textContent = ours.available;
  boxes($('ours-days'), ours.available, ours.waiting, START[$('who').value]);
  $('ours-note').textContent = ours.waiting
    ? `${days(ours.waiting)} held until we know.`
    : ours.available === theirs.days
      ? 'The books agree.'
      : 'Updated by the next sync.';
  $('hr-left').textContent = theirs.days;
  boxes($('hr-days'), theirs.days, 0, START[$('who').value]);
  const booked = hr.bookings.filter(mine).length;
  $('hr-note').textContent =
    `${booked || 'No'} ${booked === 1 ? 'booking' : 'bookings'}.`;

  document.querySelector(`[name=mode][value=${hr.mode}]`).checked = true;
  $('line').className = hr.mode === 'answers' ? 'line' : 'line broken';
  $('line-note').textContent = LINE[hr.mode];

  $('settle').hidden = !list.some(({ status }) => status === 'UNCLEAR');
  $('list').replaceChildren(...list.map(row));
  if (!list.length) {
    const li = document.createElement('li');
    li.style.display = 'block';
    li.textContent =
      'Nothing yet. Pick “Books the days, then hangs up” above and ask for leave.';
    $('list').append(li);
  }
}

function row(request) {
  const li = $('row').content.cloneNode(true);
  const set = (name, text) => (li.querySelector(name).textContent = text);
  set(
    '.what',
    `${title(request.employeeId)}, ${days(request.days)} from ${shortDate(request.startDate)}`,
  );
  set('.status', STATUS[request.status]);
  li.querySelector('.status').classList.add(request.status);
  const asked =
    request.tries === 1 ? 'Asked once' : `Asked ${request.tries} times`;
  set(
    '.why',
    {
      APPROVED:
        request.tries === 1
          ? 'Booked at the first try.'
          : `${asked}, booked once.`,
      REJECTED: request.reason,
      UNCLEAR: `${asked}. We don't know if it was booked, so we keep asking.`,
      PENDING: 'Waiting for the HR system.',
    }[request.status],
  );
  li.firstElementChild.dataset.id = request.id;
  const again = li.querySelector('.again');
  again.hidden = request.status === 'REJECTED';
  again.onclick = () =>
    run(async () => {
      await send(request);
      return 'Same request, sent again. Look at the HR book: nothing more was taken.';
    });
  return li;
}

const send = ({ id, employeeId, locationId, startDate, endDate, days }) =>
  call('/requests', { id, employeeId, locationId, startDate, endDate, days });

async function run(action) {
  const pressed = document.activeElement;
  const id = pressed.closest('li')?.dataset.id;
  setButtons(false);
  $('line').className = 'line busy';
  $('line-note').textContent = 'Asking';
  shown = undefined;
  let text;
  try {
    text = await action();
  } catch (error) {
    text = error.message;
  }
  await refresh().catch(
    () => (text = 'The service does not answer. Is it still running?'),
  );
  $('message').textContent = text;
  setButtons(true);
  // A button that was switched off or drawn again loses the keyboard. Give it back.
  const back = id
    ? document.querySelector(`[data-id="${id}"] .again`)
    : pressed;
  if (back?.isConnected && !back.hidden) back.focus();
  else $('message').focus();
}

function setButtons(on) {
  document
    .querySelectorAll('button')
    .forEach((button) => (button.disabled = !on));
}

$('ask').onsubmit = (event) => {
  event.preventDefault();
  const [employeeId, locationId] = $('who').value.split(' ');
  // The id is made here, before the first send. That is what makes a repeat recognisable.
  const request = {
    id: newId(),
    employeeId,
    locationId,
    startDate: $('start').value,
    endDate: $('end').value,
    days: $('days').valueAsNumber,
  };
  void run(async () => {
    const { status, reason } = await send(request);
    if (status === 'APPROVED') {
      nextDates(request.endDate);
      return 'Approved.';
    }
    if (status === 'REJECTED') return `Turned down: ${reason}`;
    nextDates(request.endDate);
    return 'The answer got lost. The days are held here until the HR system says what it did.';
  });
};

$('settle').onclick = () =>
  run(async () => {
    const { asked, settled } = await call('/requests/settle', {});
    return settled === asked
      ? 'Settled. Every day was spent once.'
      : 'Still no answer. Set the HR system to “Answers” and try again.';
  });

$('modes').onchange = async (event) => {
  await call('/demo-hr/mode', { mode: event.target.value });
  await refresh();
};
$('who').onchange = refresh;

const iso = (time) => new Date(time).toISOString().slice(0, 10);
function nextDates(after) {
  const DAY = 86_400_000;
  let first = Date.parse(after) + DAY;
  while ([0, 5, 6].includes(new Date(first).getUTCDay())) first += DAY;
  $('start').value = iso(first);
  $('end').value = iso(first + DAY);
  $('days').value = 2;
}

// Chosen before this script was here.
const early = document.querySelector('[name=mode]:checked')?.value;
try {
  if (early) await call('/demo-hr/mode', { mode: early });
  await refresh();
} catch (error) {
  $('message').textContent = $('ours-note').textContent =
    'The service does not answer. Is it running?';
  throw error;
}
const last = requests
  .map(({ endDate }) => endDate)
  .sort()
  .at(-1);
// Today on the calendar on the wall here, not in Greenwich. Swedish dates are YYYY-MM-DD.
const today = new Date().toLocaleDateString('sv');
nextDates([today, last ?? ''].sort().at(-1));
// Wide enough for any real leave. It is here for slips like 2072 or 20277.
const year = Number(today.slice(0, 4));
for (const id of ['start', 'end']) {
  $(id).min = `${year - 1}-01-01`;
  $(id).max = `${year + 5}-12-31`;
}
setButtons(true);
// The service asks again by itself every 30 seconds. Show it when it does.
setInterval(
  () => document.querySelector('button:disabled') || refresh().catch(() => {}),
  5000,
);
