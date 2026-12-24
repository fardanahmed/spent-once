import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'node:path';
import { AppModule } from './app.module';
import { BalancesService } from './balances/balances.service';

export function configure(app: NestExpressApplication) {
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }),
  );
  // The page plays with the pretend HR system. Next to a real one there is nothing for it to show.
  if (!process.env.HR_URL) {
    app.useStaticAssets(join(__dirname, '..', 'public'));
  }
  return app;
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  await configure(app).listen(process.env.PORT ?? 3000);
  await app.get(BalancesService).sync();
}
if (require.main === module) void bootstrap();
