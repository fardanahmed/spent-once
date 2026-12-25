import { IsOptional, IsString } from 'class-validator';

export class EmployeeFilter {
  @IsOptional()
  @IsString()
  employeeId?: string;
}
