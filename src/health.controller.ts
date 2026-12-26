import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';

/** For whoever decides if requests are sent here. Without its tables the service can't take one. */
@Controller('health')
export class HealthController {
  constructor(private readonly tables: DataSource) {}

  @Get()
  async health() {
    try {
      await this.tables.query('SELECT FROM requests LIMIT 1');
    } catch {
      throw new ServiceUnavailableException('The database is not ready.');
    }
    return { ok: true };
  }
}
