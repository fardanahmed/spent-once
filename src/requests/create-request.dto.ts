import {
  IsNumber,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  registerDecorator,
} from 'class-validator';

const DAY_MS = 86_400_000;

function IsDay() {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: 'isDay',
      target: target.constructor,
      propertyName,
      options: { message: `${propertyName} must be a real date, YYYY-MM-DD` },
      validator: {
        // Date.parse turns 30 February into March, so compare it with itself.
        validate: (value: unknown) =>
          typeof value === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(value) &&
          !Number.isNaN(Date.parse(value)) &&
          new Date(value).toISOString().startsWith(value),
      },
    });
}

export class CreateRequestDto {
  @IsUUID()
  id: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  employeeId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  locationId: string;

  @IsDay()
  startDate: string;

  @IsDay()
  endDate: string;

  @IsNumber()
  @Min(0.5)
  @Max(366)
  days: number;
}

/** What one field alone cannot tell. */
export function problemWith(dto: CreateRequestDto): string | undefined {
  const length =
    (Date.parse(dto.endDate) - Date.parse(dto.startDate)) / DAY_MS + 1;
  if (length < 1) return 'The last day is before the first day.';
  if (dto.days % 0.5 !== 0) return 'Days come in halves.';
  if (dto.days > length) {
    return `That is ${dto.days} days of leave in ${length} on the calendar.`;
  }
}
