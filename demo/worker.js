// The whole service, started inside a web worker.
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import Database from 'better-sqlite3';
import { IncomingMessage, ServerResponse } from 'node:http';
import { AppModule } from '../dist/app.module.js';
import { BalancesService } from '../dist/balances/balances.service.js';
import { configure } from '../dist/main.js';

const HERE = 'http://127.0.0.1:3000';

const starting = (async () => {
  await Database.ready;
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

// The service calls the HR system with fetch. SQLite loads its own file with it too.
const online = self.fetch;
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
