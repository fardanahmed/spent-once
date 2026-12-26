import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { AppModule } from './app.module';
import { BalancesService } from './balances/balances.service';
import { RequestsService } from './requests/requests.service';

/** The answers that somebody is waiting for right now. */
const running = new Set<Response>();

export function configure(app: NestExpressApplication) {
  // Said here, because stop() waits for it and Kubernetes gives 30 seconds. Node's own default may grow.
  app.getHttpServer().keepAliveTimeout = 5000;
  app.use(({ app }: Request, res: Response, next: NextFunction) => {
    // Or a sender who keeps the connection open keeps the service from stopping.
    if (app.locals.stopping) res.set('Connection', 'close');
    running.add(res);
    res.on('close', () => running.delete(res));
    next();
  });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }),
  );
  // The page plays with the pretend HR system. Next to a real one there is nothing for it to show.
  if (!process.env.HR_URL) {
    app.useStaticAssets(join(__dirname, '..', 'public'));
  }
  return app;
}

/** Works on for as long as a sender may count on a connection to this copy, and closes then. */
export async function stop(app: NestExpressApplication) {
  app.setLocal('stopping', true);
  for (const res of running)
    if (!res.headersSent) res.set('Connection', 'close');
  // Closing a quiet connection right now can lose a request that is on its way.
  // Node promises the sender five seconds (keepAliveTimeout), and closes a quiet one a second after them.
  await sleep(app.getHttpServer().keepAliveTimeout + 1000);
  return app.close();
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  process.once('SIGTERM', () => void stop(app));
  await configure(app).listen(process.env.PORT ?? 3000);
  await app.get(BalancesService).sync();
  // Whoever still waits from before the stop is asked about now, not at the next full hour.
  await app.get(RequestsService).settleOpen();
}
if (require.main === module) void bootstrap();
