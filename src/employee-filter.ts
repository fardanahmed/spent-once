import { IsOptional, IsString } from 'class-validator';
import { IsPlainText } from './requests/create-request.dto';

export class EmployeeFilter {
  @IsOptional()
  @IsString()
  @IsPlainText()
  employeeId?: string;
}
