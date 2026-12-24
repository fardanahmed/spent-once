import { Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { BalancesService } from './balances.service';

@Controller()
export class BalancesController {
  constructor(private readonly balances: BalancesService) {}

  @Get('balances')
  list(@Query('employeeId') employeeId?: string) {
    return this.balances.list(
      typeof employeeId === 'string' ? employeeId : undefined,
    );
  }

  @Get('sync')
  history() {
    return this.balances.history();
  }

  @Post('sync')
  @HttpCode(200)
  sync() {
    return this.balances.sync();
  }
}
