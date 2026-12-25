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
  '.wasm': 'application/wasm',
  '.png': 'image/png',
};

async function serve() {
  const server = createServer((req, res) => {
    const file = req.url === '/' ? '/index.html' : req.url;
    readFile(`site${file}`).then(
      (data) =>
        res.writeHead(200, { 'content-type': TYPES[extname(file)] }).end(data),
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

/** Words broken in the middle, and values cut off in their field. */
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
      if (new Set(lines.map(({ top }) => Math.round(top))).size > 1)
        found.push(word);
    }
  }
  const pen = document.createElement('canvas').getContext('2d');
  for (const field of document.querySelectorAll('[type=date], [type=number]')) {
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
    if (values.shots)
      await page.screenshot({
        path: `${values.shots}/${name}-${width}.png`,
        fullPage: true,
      });
  };
  return { page, seen, says, look };
}

async function walk(width, height) {
  const { page, seen, says, look } = await open(width, height);
  const started = Date.now();
  await page.goto(address);
  const ask = page.getByRole('button', { name: 'Ask for leave' });
  await ask.and(page.locator(':enabled')).waitFor({ timeout: 90_000 });
  console.log(
    `${width}: ready after ${((Date.now() - started) / 1000).toFixed(1)} s`,
  );
  const afterLoading = seen.requests.length;
  await says('#ours-left', '12');
  await look('start');

  // Booked, but the answer is lost.
  await page.getByLabel('Books the days, then hangs up').check();
  await says('#line-note', 'Books, then hangs up');
  await ask.click();
  await says('#message', 'The answer got lost');
  await says('.status', 'Not clear yet');
  await says('#ours-note', '2 days held');
  await says('#hr-left', '10');
  await look('unclear');

  // Sending it again takes nothing more, and the keyboard stays on the button.
  const again = page.getByRole('button', { name: 'Send it again' });
  await again.press('Enter');
  await says('#message', 'nothing more was taken');
  await says('#hr-note', '1 booking.');
  assert.equal(
    await page.evaluate(() => document.activeElement.textContent),
    'Send it again',
  );

  // Once the line works the same request is settled, and booked once.
  await page.getByLabel('Answers', { exact: true }).check();
  await page
    .getByRole('button', { name: 'Ask the HR system again now' })
    .click();
  await says('#message', 'Every day was spent once');
  await says('.why', 'booked once');
  await says('#hr-note', '1 booking.');
  await says('#ours-left', '10');
  await look('settled');

  // A refusal with a reason.
  await page.getByLabel('Who').selectOption('sana lahore');
  await page.getByLabel('Last day').fill('2031-01-31');
  await page.getByRole('spinbutton', { name: 'Days' }).fill('5');
  await ask.click();
  await says('#message', 'Turned down: Only 4 days left.');

  const { host } = new URL(address);
  assert.deepEqual(
    seen.requests.filter((url) => new URL(url).host !== host),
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

/** The lost answer once more, in the engines of Firefox and Safari. */
async function elsewhere(engine) {
  const other = await engine.launch();
  const { page, seen, says } = await open(390, 844, {}, other);
  await page.goto(address);
  const ask = page.getByRole('button', { name: 'Ask for leave' });
  await ask.and(page.locator(':enabled')).waitFor({ timeout: 90_000 });
  await page.getByLabel('Books the days, then hangs up').check();
  await ask.click();
  await says('.status', 'Not clear yet');
  await says('#hr-note', '1 booking.');
  await page.getByLabel('Answers', { exact: true }).check();
  await page
    .getByRole('button', { name: 'Ask the HR system again now' })
    .click();
  await says('#message', 'Every day was spent once');
  await says('#hr-note', '1 booking.');
  assert.deepEqual(seen.problems, []);
  await other.close();
}

/** On a slow line people press things before the scripts are there. */
async function early() {
  const { page, seen, says } = await open(390, 844);
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route(/\.(js|wasm)$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(address, { waitUntil: 'commit' });
  await page.getByLabel('Books the days, then hangs up').check();
  assert.ok(
    await page.getByRole('button', { name: 'Ask for leave' }).isDisabled(),
  );
  await says('#ours-note', 'Loading the service, about');
  release();
  await says('#line-note', 'Books, then hangs up');
  assert.ok(await page.getByLabel('Books the days, then hangs up').isChecked());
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
  for (const file of ['worker.js', 'app.js', 'sqlite3.wasm']) {
    const { page, says } = await open(390, 844);
    await page.route(`**/${file}`, (route) => route.abort());
    await page.goto(address);
    await says('#ours-note', 'The demo could not start');
    await page.context().close();
  }
}

/** Nothing here works without JavaScript, so nothing here may look as if it did. */
async function noScript() {
  const { page } = await open(280, 653, { javaScriptEnabled: false });
  await page.goto(address);
  assert.ok(await page.locator('header noscript p').isVisible());
  assert.ok(!(await page.locator('#ours-note').isVisible()));
  assert.equal(await page.getByRole('button').count(), 0);
  await page.context().close();
}

async function careless() {
  const { page, seen, says, look } = await open(280, 653);
  // Missing in older browsers, and wherever the page is opened over http in the home network.
  await page.addInitScript(() => delete Crypto.prototype.randomUUID);
  await page.goto(address);
  const ask = page.getByRole('button', { name: 'Ask for leave' });
  await ask.and(page.locator(':enabled')).waitFor({ timeout: 90_000 });

  // A slip of the finger in the year is caught in the field, and nothing typed is lost.
  await page.getByLabel('First day').fill('9999-12-30');
  await page.getByLabel('Last day').fill('9999-12-31');
  await ask.click();
  assert.equal(await page.locator('#start:invalid').count(), 1);
  assert.equal(await page.getByLabel('Last day').inputValue(), '9999-12-31');
  assert.equal(await page.locator('#list li[data-id]').count(), 0);

  const soon = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel('First day').fill(soon);
  await page.getByLabel('Last day').fill(soon);
  await page.getByRole('spinbutton', { name: 'Days' }).fill('1');
  await ask.click();
  await says('#message', 'Approved.');
  await look('narrow');
  assert.deepEqual(seen.problems, []);
  await page.context().close();
}

/** Letters set twice as large in the browser, on an old narrow phone and on a new one. */
async function large(width, height) {
  const { page, says, look } = await open(width, height, {}, largeLetters);
  await page.goto(address);
  const ask = page.getByRole('button', { name: 'Ask for leave' });
  await ask.and(page.locator(':enabled')).waitFor({ timeout: 90_000 });
  await look('large-start');
  await page.getByLabel('Books the days, then hangs up').check();
  await ask.click();
  await says('.status', 'Not clear yet');
  await look('large-unclear');
  await page.context().close();
}

try {
  await walk(1440, 900);
  await walk(390, 844);
  await elsewhere(firefox);
  await elsewhere(webkit);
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
