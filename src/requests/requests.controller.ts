import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { EmployeeFilter } from '../employee-filter';
import { CreateRequestDto } from './create-request.dto';
import { RequestsService } from './requests.service';

@Controller('requests')
export class RequestsController {
  constructor(private readonly requests: RequestsService) {}

  @Post()
  submit(@Body() dto: CreateRequestDto) {
    return this.requests.submit(dto);
  }

  @Post('settle')
  @HttpCode(200)
  settle() {
    return this.requests.settleOpen();
  }

  @Get()
  list(@Query() { employeeId }: EmployeeFilter) {
    return this.requests.list(employeeId);
  }

  @Get('needs-person')
  needPerson() {
    return this.requests.needPerson();
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.requests.get(id);
  }
}
