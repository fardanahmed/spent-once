import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { join } from 'node:path';
import { AppModule } from './app.module';
import { BalancesService } from './balances/balances.service';
import { RequestsService } from './requests/requests.service';

export function configure(app: NestExpressApplication) {
  app.use(({ app }: Request, res: Response, next: NextFunction) => {
    // Or a sender who keeps the connection open keeps the service from stopping.
    if (app.locals.stopping) res.set('Connection', 'close');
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

/** Takes no new connection and finishes what has begun. */
export function stop(app: NestExpressApplication) {
  app.setLocal('stopping', true);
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
