// Walks through the demo in a real browser. node demo/check.mjs [--address=https://...] [--shots=folder]
import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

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

async function open(width, height) {
  const context = await browser.newContext({ viewport: { width, height } });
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

/** Without the worker there is no demo. The page has to say so. */
async function broken() {
  const { page, says } = await open(390, 844);
  await page.route('**/worker.js', (route) => route.abort());
  await page.goto(address);
  await says('#ours-note', 'The demo could not start');
  await page.context().close();
}

try {
  await walk(1440, 900);
  await walk(390, 844);
  await early();
  await broken();
  await shared();
  console.log('The demo works.');
} finally {
  await browser.close();
}
