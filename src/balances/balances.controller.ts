import { Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { EmployeeFilter } from '../employee-filter';
import { BalancesService } from './balances.service';

@Controller()
export class BalancesController {
  constructor(private readonly balances: BalancesService) {}

  @Get('balances')
  list(@Query() { employeeId }: EmployeeFilter) {
    return this.balances.list(employeeId);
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
