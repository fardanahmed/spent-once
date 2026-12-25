// The whole service, started inside a web worker.
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import { IncomingMessage, ServerResponse } from 'node:http';
import { AppModule } from '../dist/app.module.js';
import { BalancesService } from '../dist/balances/balances.service.js';
import { configure } from '../dist/main.js';
import { open } from './pg.js';

const HERE = 'http://127.0.0.1:3000';
const online = self.fetch;

async function get(name) {
  const answer = await online(name);
  if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
  return answer;
}

/** The files of PostgreSQL. The page hears how much of them is here. */
async function load(...names) {
  const answers = await Promise.all(names.map(get));
  const total = answers.reduce(
    (sum, { headers }) => sum + Number(headers.get('content-length')),
    0,
  );
  let loaded = 0;
  const count = () =>
    new TransformStream({
      transform(part, out) {
        loaded += part.length;
        postMessage({ progress: loaded / total });
        out.enqueue(part);
      },
    });
  return Promise.all(
    answers.map(({ body }) =>
      new Response(
        body.pipeThrough(count()).pipeThrough(new DecompressionStream('gzip')),
      ).blob(),
    ),
  );
}

const starting = (async () => {
  const [code, fsBundle, loadDataDir] = await load(
    'pglite.wasm.gz',
    'pglite.data.gz',
    'database.tar.gz',
  );
  await open({
    pgliteWasmModule: await WebAssembly.compile(await code.arrayBuffer()),
    fsBundle,
    loadDataDir,
    // This one makes a new database, and here is one already. The shortest file that is WebAssembly.
    initdbWasmModule: new WebAssembly.Module(
      Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0),
    ),
    extensions: {
      btree_gist: {
        name: 'btree_gist',
        // Loaded here, because PGlite starts without it when it is missing. Then nothing can be saved.
        setup: async () => {
          const file = await (await get('btree_gist.tar.gz')).blob();
          return { bundlePath: new URL(URL.createObjectURL(file)) };
        },
      },
    },
  });
  const app = configure(
    await NestFactory.create(AppModule, new ExpressAdapter(), {
      abortOnError: false,
      logger: { log() {}, warn: console.info, error: console.error },
    }),
  );
  app.disable('etag');
  await app.init();
  return app;
})();

/** One request to the service, without a network in between. */
async function request(
  path,
  { method = 'GET', headers = {}, body, signal } = {},
) {
  const app = await starting;
  return new Promise((resolve, reject) => {
    const req = Object.assign(new IncomingMessage(), {
      method,
      url: path,
      headers: { host: '127.0.0.1:3000', ...headers },
      body: body && JSON.parse(body),
    });
    const res = new ServerResponse(req);
    res.on('finish', () =>
      resolve(
        new Response(res._data, {
          status: res.statusCode,
          headers: res.getHeaders(),
        }),
      ),
    );
    // This is how the pretend HR system cuts the line. Whoever waits for the answer only learns that much.
    res.destroy = () => reject(new TypeError('The connection was cut.'));
    signal?.addEventListener('abort', () => reject(signal.reason));
    app.getHttpAdapter().getInstance()(req, res);
  });
}

// The service calls the HR system with fetch.
self.fetch = (url, init) =>
  String(url).startsWith(HERE)
    ? request(String(url).slice(HERE.length), init)
    : online(url, init);

const ready = starting.then((app) => app.get(BalancesService).sync());
ready.catch((error) => postMessage({ failed: String(error) }));

onmessage = async ({ data: { id, path, init } }) => {
  await ready;
  const response = await request(path, init);
  postMessage({ id, status: response.status, body: await response.text() });
};
