import {
  isISO8601,
  IsNumber,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  NotContains,
  ValidateBy,
} from 'class-validator';

const DAY_MS = 86_400_000;

/** PostgreSQL cannot store a zero byte in a text. */
export const IsPlainText = () =>
  NotContains('\0', { message: '$property must be text' });

const IsDay = () =>
  ValidateBy({
    name: 'isDay',
    validator: {
      validate: (value) =>
        typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        // Strict is what refuses 30 February.
        isISO8601(value, { strict: true }),
      defaultMessage: () => '$property must be a real date, YYYY-MM-DD',
    },
  });

export class CreateRequestDto {
  @IsUUID()
  id: string;

  @IsString()
  @IsPlainText()
  @MinLength(1)
  @MaxLength(100)
  employeeId: string;

  @IsString()
  @IsPlainText()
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
