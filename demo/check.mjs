// Walks through the demo in a real browser. node demo/check.mjs [--address=https://...] [--shots=folder]
import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, firefox, webkit } from 'playwright';

const { values } = parseArgs({
  options: { address: { type: 'string' }, shots: { type: 'string' } },
});
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.gz': 'application/gzip',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

async function serve() {
  const server = createServer((req, res) => {
    const file = req.url === '/' ? '/index.html' : req.url;
    readFile(`site${file}`).then(
      (data) =>
        res
          .writeHead(200, {
            'content-type': TYPES[extname(file)],
            'content-length': data.length,
          })
          .end(data),
      () => res.writeHead(404).end(),
    );
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  server.unref();
  return `http://127.0.0.1:${server.address().port}/`;
}

const address = values.address ?? (await serve());
const browser = await chromium.launch();
// The reader's own setting. Unlike a style on the page, it also moves the breakpoints that are set in rem.
const largeLetters = await chromium.launch({
  args: ['--blink-settings=defaultFontSize=32'],
});

/** Words broken in the middle or cut off at the edge, and values cut off in their field. */
function unreadable() {
  const found = [];
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (texts.nextNode()) {
    const { data, parentElement } = texts.currentNode;
    if (!parentElement.checkVisibility()) continue;
    for (const { 0: word, index } of data.matchAll(/[\p{L}\p{N}]+/gu)) {
      range.setStart(texts.currentNode, index);
      range.setEnd(texts.currentNode, index + word.length);
      const lines = [...range.getClientRects()].filter(
        ({ width }) => width > 1,
      );
      if (
        new Set(lines.map(({ top }) => Math.round(top))).size > 1 ||
        lines.some(({ left, right }) => left < 0 || right > innerWidth)
      )
        found.push(word);
    }
  }
  const pen = document.createElement('canvas').getContext('2d');
  for (const field of document.querySelectorAll('[type=date], [type=number]')) {
    if (!field.checkVisibility()) continue;
    const { font, fontSize, paddingLeft, paddingRight } =
      getComputedStyle(field);
    pen.font = font;
    // The calendar sign and the arrows need about one letter.
    const needs = pen.measureText(field.value).width + parseFloat(fontSize);
    const has =
      field.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
    if (needs > has) found.push(field.id);
  }
  return found;
}

/** What a finger can press and is lower than 44 px. */
function tooLow() {
  const targets =
    'a, button, summary, select, input:not([type=radio]), label:has([type=radio])';
  return [...document.querySelectorAll(targets)]
    .filter((one) => one.checkVisibility())
    .map((one) => [
      one.textContent.trim() || one.id,
      one.getBoundingClientRect().height,
    ])
    .filter(([, height]) => height > 0 && height < 43.5);
}

async function open(width, height, options, from = browser) {
  const context = await from.newContext({
    viewport: { width, height },
    ...options,
  });
  const page = await context.newPage();
  const seen = { requests: [], problems: [] };
  page.on('request', (request) => seen.requests.push(request.url()));
  page.on(
    'console',
    (message) =>
      message.type() === 'error' && seen.problems.push(message.text()),
  );
  page.on('pageerror', (error) => seen.problems.push(String(error)));

  const says = async (selector, text) => {
    try {
      await page.locator(selector).filter({ hasText: text }).first().waitFor();
    } catch {
      assert.fail(
        `${selector} at ${width}: expected "${text}", it says "${await page.locator(selector).first().innerText()}"`,
      );
    }
  };
  const look = async (name) => {
    // A stamp that is still landing is half see-through.
    await page.evaluate(() =>
      Promise.allSettled(document.getAnimations().map((one) => one.finished)),
    );
    const { violations } = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(
      violations.map(({ id, nodes }) => [id, nodes[0].html]),
      [],
      `${name} at ${width}`,
    );
    const over = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    assert.ok(over <= 0, `${name} is ${over} px too wide at ${width}`);
    assert.deepEqual(
      await page.evaluate(unreadable),
      [],
      `${name} at ${width}`,
    );
    if (width <= 640)
      assert.deepEqual(
        await page.evaluate(tooLow),
        [],
        `${name} at ${width}: too low for a finger`,
      );
    if (values.shots)
      await page.screenshot({
        path: `${values.shots}/${name}-${width}.png`,
        fullPage: true,
      });
  };
  return { page, seen, says, look };
}

/**
 * What the service and the HR system wrote down, asked past the page.
 * Not how often it asked: it does that by itself on every half minute of the clock.
 */
const books = (page) =>
  page.evaluate(async () => {
    const get = async (path) => (await fetch(path)).json();
    const [requests, { bookings }] = [
      await get('/requests'),
      await get('/demo-hr/state'),
    ];
    return {
      requests: requests.map(({ status }) => status),
      booked: bookings.length,
    };
  });

/** One press loads the service. When it is there, the story plays. */
async function press(page) {
  await page.locator('#next').click();
  await page.locator('.more').waitFor({ timeout: 90_000 });
}
async function start(page) {
  await page.goto(address);
  await press(page);
}

async function walk(width, height) {
  const { page, seen, says, look } = await open(width, height);
  const next = page.locator('#next');
  const number = () => page.locator('.ours .number').innerText();

  // Who presses nothing sees how it ends, and loads nothing big.
  await page.goto(address);
  await says('#next:enabled', 'Start the demo');
  await says('#size', /^Loads about \d MB$/);
  await says('#what', 'The HR system booked Amir’s two days off');
  await says('#sent', 'No answer, so Amir sent it 4 times');
  await says('#booked', '1 booking');
  await says('.left >> nth=0', '10 of 12 days left. 2 are set aside');
  await says('.left >> nth=1', '10 of 12 days left.');
  assert.equal(
    await page.locator('.about a').getAttribute('href'),
    'https://fardanahmed.github.io/#contact',
  );
  await look('first');
  assert.deepEqual(
    seen.requests.filter((url) => /worker|\.gz/.test(url)),
    [],
    'the service was loaded before anybody asked for it',
  );

  // The download can be seen on the button.
  await next.evaluate((button) => {
    window.labels = [];
    new MutationObserver(() => labels.push(button.textContent)).observe(
      button,
      { childList: true },
    );
  });
  // From the press on nothing above the ticket may move it. Somebody reads it.
  await page.locator('.ours').evaluate((half) => {
    window.tops = new Set();
    const watch = () => {
      window.tops.add(half.offsetTop);
      requestAnimationFrame(watch);
    };
    watch();
  });
  const started = Date.now();
  await press(page);
  console.log(
    `${width}: ready after ${((Date.now() - started) / 1000).toFixed(1)} s`,
  );
  const afterLoading = seen.requests.length;
  assert.ok(await page.locator('#size').isHidden());
  const labels = await page.evaluate(() => window.labels);
  assert.ok(labels.some((label) => /^Loading, [1-9]\d?%$/.test(label)));
  await says('#what', 'The demo is running.');

  // It starts as one ticket, both halves alike.
  await says('[data-ours=whole] #ours-note', 'Both sides agree.');
  await says('.left >> nth=0', '12 of 12 days left.');
  await says('.left >> nth=1', '12 of 12 days left.');
  const [ours, theirs] = await page
    .locator('.half')
    .evaluateAll((halves) => halves.map((half) => half.offsetHeight));
  if (width > 960) assert.equal(ours, theirs, 'the halves differ in height');
  assert.equal(await page.locator('.ticket .stamp:visible').count(), 0);

  // It tears: booked over there, and no answer here.
  await says('[data-ours=held] #line', 'booked, then stopped answering');
  await says('.ours .place', 'No answer yet');
  await says('.theirs .stamp', 'Booked');
  await says('.left >> nth=0', '10 of 12 days left. 2 are set aside');
  // Sent four times, booked once. The service says so too, not only the page.
  await says('#sent', 'No answer, so Amir sent it 4 times');
  await says('#booked', '1 booking');
  await says('.left >> nth=1', '10 of 12 days left.');
  assert.deepEqual(await books(page), { requests: ['UNCLEAR'], booked: 1 });
  assert.equal(await page.evaluate(() => window.tops.size), 1, 'it jumped');
  await look('lost');

  // The button lets the HR system answer, and the keyboard stays on it.
  await next.press('Enter');
  await says('#message', 'so the request is approved. Sent 4 times, booked');
  await says('[data-ours=approved] .ours .stamp', 'Approved');
  await says('#ours-note', 'Both sides agree.');
  await says('#next:focus', 'Play it again');
  assert.deepEqual(await books(page), { requests: ['APPROVED'], booked: 1 });
  assert.ok(await page.locator('#why').isHidden());
  assert.equal(await page.evaluate(() => window.tops.size), 1, 'it jumped');
  await look('answered');

  // Once more, and the button pressed before the ticket tears. The words stay the same.
  const first = await number();
  await next.press('Enter');
  await says('[data-ours=whole] #next', 'Let the HR system answer');
  assert.notEqual(await number(), first);
  await next.press('Enter');
  await says('#message', 'is approved. Sent once, booked once.');
  await says('.left >> nth=0', '8 of 12 days left. Both sides agree.');
  await says('.left >> nth=1', '8 of 12 days left.');

  // An approved request that is sent again takes nothing more.
  await page.getByText('Change what the HR system does').click();
  await page.getByRole('button', { name: 'Send it again' }).press('Enter');
  await says('#sent', 'Amir sent it 2 times');
  await says('#again:focus', 'Send it again');
  assert.deepEqual(await books(page), {
    requests: ['APPROVED', 'APPROVED'],
    booked: 2,
  });

  // Down: nothing is booked, and that is not clear here either.
  await page.getByRole('button', { name: 'Ask for other leave' }).click();
  // The choices stand above the form, and the keyboard is on them.
  await says('.more:has(:checked:focus) + .ticket h2', 'Ask for leave');
  assert.ok(await page.getByText('Change what the HR system does').isHidden());
  await look('form');
  await page.getByLabel('Is down').check();
  const ask = page.getByRole('button', { name: 'Ask for leave' });
  await ask.click();
  // Nothing was sent, so no answer got lost.
  await says('#message', 'The HR system is down. The 2 days are held');
  assert.ok(await page.locator('#why').isHidden());
  await says('.ticket + .more', 'Change what the HR system does');
  await says('#line', 'No connection to the HR system');
  assert.ok(await page.locator('.theirs').isHidden());
  assert.equal(
    await page
      .locator('.slip')
      .evaluate((slip) => getComputedStyle(slip).opacity),
    '0',
    'an answer that was never given',
  );
  await page.getByRole('button', { name: 'Ask the HR system again' }).click();
  await says('#message', 'Still no answer.');
  assert.equal((await books(page)).booked, 2);
  await look('down');
  // An hour later a person has to look, and nothing is given away.
  await page.getByRole('button', { name: 'Let an hour pass' }).click();
  await says('.ours .place', 'Needs a person');
  await says('#message', 'Needs a person: no answer for over an hour.');
  await says('#ours-note', '2 are set aside');
  assert.ok(await page.locator('#why').isHidden());
  assert.ok(await page.locator('#hour').isHidden());
  await look('person');
  // Asked again and still down. That is a warning in the console, not an error of the page.
  await page.getByRole('button', { name: 'Ask the HR system again' }).click();
  await says('#message', 'Still no answer.');
  await next.click();
  await says('#message', 'is approved. Sent once, booked once.');
  await says('#booked', '1 booking');

  // Too late is no answer either.
  await page.getByRole('button', { name: 'Ask for other leave' }).click();
  await page.getByLabel('Who').selectOption('sana dubai');
  await page.getByLabel('Answers too late').check();
  await ask.click();
  await says('[data-ours=held] #line', 'booked, then answered too late');
  await says('#message', 'The answer got lost. The days are held here');
  await says('#why', /Not clear yet\s+Asked (once|2 times)\./);
  await says('.ours .who', 'Sana’s request, 2 days');
  await says('.left >> nth=1', '7 of 9 days left.');

  // A refusal with a reason.
  await page.getByRole('button', { name: 'Ask for other leave' }).click();
  await page.getByLabel('Answers', { exact: true }).check();
  await page.getByLabel('Who').selectOption('sana lahore');
  // Monday to the Friday after. The form counts the working days.
  await page.getByLabel('Last day').fill('2031-01-17');
  await page.getByLabel('First day').fill('2031-01-06');
  const days = page.getByRole('spinbutton', { name: 'Days' });
  assert.equal(await days.inputValue(), '10');
  await ask.click();
  await says('#message', 'Turned down: Only 4 days left.');
  await says('#line', 'The HR system said no');
  await look('refused');
  // His next days, not the ones after a leave that was refused to somebody else.
  await next.click();
  await says('[data-ours=held] .ours .who', 'Amir’s request, 2 days');
  const day = await page.evaluate(
    async () => (await (await fetch('/requests')).json())[0].startDate,
  );
  assert.ok(day < '2031', `the next leave is on ${day}`);

  const { host } = new URL(address);
  assert.deepEqual(
    seen.requests.filter(
      (url) => url.startsWith('http') && new URL(url).host !== host,
    ),
    [],
    'other hosts were asked',
  );
  assert.deepEqual(
    seen.requests.slice(afterLoading),
    [],
    'the network was used after loading',
  );
  assert.deepEqual(seen.problems, []);
  await page.context().close();
}

/** The same story in the engines of Firefox and Safari. */
async function elsewhere(engine) {
  const other = await engine.launch();
  const { page, seen, says } = await open(390, 844, {}, other);
  await start(page);
  await says('#sent', 'No answer, so Amir sent it 4 times');
  await page.locator('#next').click();
  await says('#message', 'Sent 4 times, booked once.');
  assert.deepEqual(await books(page), { requests: ['APPROVED'], booked: 1 });
  assert.deepEqual(seen.problems, []);
  await other.close();
}

/** Who wants less motion gets the end of the play at once. */
async function calm() {
  const { page, says } = await open(390, 844, { reducedMotion: 'reduce' });
  await start(page);
  const started = Date.now();
  await says('#sent', 'No answer, so Amir sent it 4 times');
  assert.ok(Date.now() - started < 2500, 'it was played, not shown');
  assert.equal(
    await page.evaluate(() => document.getAnimations().length),
    0,
    'something moves',
  );
  assert.deepEqual(await books(page), { requests: ['UNCLEAR'], booked: 1 });
  await page.context().close();
}

/** The real letters come after the first picture of the page. Says how far it jumps when they do. */
async function still(width, { blocked = false } = {}) {
  // As a phone draws it, with three dots to the pixel.
  const { page, says } = await open(width, 844, { deviceScaleFactor: 3 });
  // The request number is random and letters differ in width. B is the widest.
  await page.addInitScript(
    () => (crypto.getRandomValues = (bytes) => bytes.fill(0xbb)),
  );
  let send;
  const held = new Promise((done) => (send = done));
  await page.route('**/*.woff2', async (route) => {
    await held;
    await (blocked ? route.abort() : route.continue());
  });
  await page.goto(address, { waitUntil: 'commit' });
  await page.waitForFunction(
    () => performance.getEntriesByName('first-contentful-paint').length,
  );
  send();
  await page.waitForLoadState();
  await says('.ours .number', 'Request BBBB');
  const jump = await page.evaluate(async () => {
    await document.fonts.ready;
    let sum = 0;
    const moved = [];
    new PerformanceObserver((list) => {
      for (const { value, sources } of list.getEntries()) {
        sum += value;
        for (const { node, previousRect, currentRect } of sources)
          moved.push(
            `${node?.className || node?.nodeName} from ${previousRect.y} to ${currentRect.y}, height ${previousRect.height} to ${currentRect.height}`,
          );
      }
    }).observe({ type: 'layout-shift', buffered: true });
    await new Promise((done) => setTimeout(done, 500));
    const missing = [...document.fonts]
      .filter((font) => !font.family.includes('stand-in'))
      .filter((font) => font.status !== 'loaded')
      .map((font) => `${font.family} ${font.weight}`);
    return { sum, moved, missing };
  });
  await page.context().close();
  // Without them nothing moves, and nothing is measured.
  assert.deepEqual(jump.missing, [], `the fonts did not load at ${width}`);
  return jump;
}

async function steady() {
  const jumps = [];
  let worst = 0;
  for (let width = 320; width <= 460; width++) {
    const { sum, moved } = await still(width);
    worst = Math.max(worst, sum);
    if (sum >= 0.05) jumps.push(`${width}: ${sum} ${moved.join('; ')}`);
  }
  assert.deepEqual(jumps, [], 'the page jumps when the fonts arrive');
  console.log(`320 to 460 wide: the worst jump is ${worst.toFixed(3)}`);
  // The check has to fail when the fonts never come.
  await assert.rejects(still(390, { blocked: true }), (error) => {
    console.log(`Fonts blocked: ${error.message.split('\n')[0]}`);
    return error.message.startsWith('the fonts did not load');
  });
}

/** The service is gone for a moment. Afterwards every button works again. */
async function hiccup() {
  const { page, says } = await open(390, 844);
  await start(page);
  await page.locator('#next').click();
  await says('[data-ours=approved] #next', 'Play it again');
  // The press ended the play: nobody sends anything afterwards.
  await page.waitForTimeout(2500);
  await says('#sent', 'Amir sent it 1 time');
  await page.evaluate(() => {
    window.real = window.fetch;
    window.fetch = () => Promise.reject(new TypeError('No connection'));
  });
  await page.locator('#next').click();
  await says('#message', 'The service does not answer.');
  await page.evaluate(() => (window.fetch = window.real));
  await page.locator('#next').click();
  await says('#sent', 'No answer, so Amir sent it 4 times');
  await page.locator('#next').click();
  await says('#message', 'Sent 4 times, booked once.');
  assert.equal((await books(page)).booked, 2);
  await page.context().close();
}

/** On a slow line the ticket is there before the scripts are. */
async function early() {
  const { page, seen, says } = await open(390, 844);
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route(/\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(address, { waitUntil: 'commit' });
  await says('#next:disabled', 'Start the demo');
  await says('.ours .who', 'Amir’s request, 2 days');
  release();
  await says('#next:enabled', 'Start the demo');
  assert.deepEqual(seen.problems, []);
  await page.context().close();
}

/** A link in a chat shows a title, a sentence and a picture. */
async function shared() {
  const { page } = await open(390, 844);
  await page.goto(address);
  const tag = (name) =>
    page.locator(`meta[property="og:${name}"]`).getAttribute('content');
  for (const name of ['title', 'description', 'url'])
    assert.ok(await tag(name));
  const picture = new URL(await tag('image')).pathname.split('/').at(-1);
  const answer = await page.request.get(address + picture);
  assert.equal(answer.headers()['content-type'], 'image/png');
  await page.context().close();
}

/** Without its files there is no demo. The page has to say so. */
async function broken() {
  for (const file of [
    'app.js',
    'worker.js',
    'pglite.wasm.gz',
    'btree_gist.tar.gz',
  ]) {
    const { page, says } = await open(390, 844);
    await page.route(`**/${file}`, (route) => route.abort());
    await page.goto(address);
    if (file !== 'app.js') await page.locator('#next').click();
    await says('#message', 'The demo could not start');
    assert.ok(await page.locator('#next').isHidden());
    await page.context().close();
  }
}

/** Without JavaScript the ticket stands still and says so. Everything else can be read. */
async function noScript() {
  const { page } = await open(280, 653, { javaScriptEnabled: false });
  await page.goto(address);
  assert.ok(await page.locator('.under noscript p').isVisible());
  assert.ok(await page.getByText('Amir sent it 4 times').isVisible());
  assert.ok(await page.locator('#booked').isVisible());
  assert.ok(await page.getByText('Both are guesses.').isVisible());
  assert.equal(await page.getByRole('button').count(), 0);
  assert.ok(await page.locator('.more').isHidden());
  await page.context().close();
}

async function careless() {
  const { page, seen, says, look } = await open(280, 653);
  // Missing in older browsers, and wherever the page is opened over http in the home network.
  await page.addInitScript(() => delete Crypto.prototype.randomUUID);
  await page.goto(address);
  const room = () =>
    page.locator('#what').evaluate(async (line) => {
      await document.fonts.ready;
      return line.offsetHeight;
    });
  const reserved = await room();
  await press(page);
  // The words need a row less now, and the ticket stands right under them.
  await says('#what', 'The demo is running.');
  assert.equal(await room(), reserved, 'the line above the ticket shrinks');
  await page.getByText('Change what the HR system does').click();
  await page.getByRole('button', { name: 'Ask for other leave' }).click();
  const ask = page.getByRole('button', { name: 'Ask for leave' });
  const before = (await books(page)).requests.length;
  await look('narrow-form');

  // A slip of the finger in the year is caught in the field, and nothing typed is lost.
  await page.getByLabel('First day').fill('9999-12-30');
  await page.getByLabel('Last day').fill('9999-12-31');
  await ask.click();
  assert.equal(await page.locator('#start:invalid').count(), 1);
  assert.equal(await page.getByLabel('Last day').inputValue(), '9999-12-31');
  // Past the form the service refuses it as well, and it names the same days as the form.
  const { min, max } = await page.locator('#start').evaluate((field) => {
    field.form.noValidate = true;
    return { min: field.min, max: field.max };
  });
  await ask.click();
  await says('#message', `a real date from ${min} to ${max}`);
  await page.locator('#ask').evaluate((form) => (form.noValidate = false));
  assert.equal((await books(page)).requests.length, before);

  // What the service refuses is said in its words, and the form stays as it is.
  const day = (days) =>
    new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel('First day').fill(day(31));
  await page.getByLabel('Last day').fill(day(30));
  await ask.click();
  await says('#message', 'the last day');
  assert.equal(await page.getByLabel('Last day').inputValue(), day(30));

  await page.getByLabel('Answers', { exact: true }).check();
  await page.getByLabel('First day').fill(day(30));
  // The number is a proposal. Somebody may work on that day, or on half of it.
  await page.getByRole('spinbutton', { name: 'Days' }).fill('0.5');
  await ask.click();
  await says('#message', 'Approved. Booked at the first try.');
  await says('.ours .who', 'Amir’s request, 0.5 days');
  await look('narrow');
  assert.deepEqual(seen.problems, []);
  await page.context().close();
}

/** Letters set twice as large in the browser, on an old narrow phone and on a new one. */
async function large(width, height) {
  const { page, says, look } = await open(width, height, {}, largeLetters);
  await start(page);
  await says('#sent', '4 times');
  await look('large-lost');
  await page.locator('#next').click();
  await says('#message', 'Sent 4 times, booked once.');
  await look('large-answered');
  await page.getByText('Change what the HR system does').click();
  await page.getByRole('button', { name: 'Ask for other leave' }).click();
  await look('large-form');
  await page.context().close();
}

try {
  await walk(1440, 900);
  await walk(390, 844);
  await elsewhere(firefox);
  await elsewhere(webkit);
  await calm();
  await steady();
  await hiccup();
  await early();
  await broken();
  await noScript();
  await careless();
  await large(280, 653);
  await large(390, 844);
  await shared();
  console.log('The demo works.');
} finally {
  await browser.close();
  await largeLetters.close();
}
