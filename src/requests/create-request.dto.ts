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

/** Wide enough for any real leave. The form has the same days (public/app.js), and demo/check.mjs compares the two. */
const range = () => {
  const year = new Date().getFullYear();
  return { first: `${year - 1}-01-01`, last: `${year + 5}-12-31` };
};
const realDate = () => `a real date from ${range().first} to ${range().last}`;

const IsDay = () =>
  ValidateBy({
    name: 'isDay',
    validator: {
      validate: (value) =>
        typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        // Strict is what refuses 30 February.
        isISO8601(value, { strict: true }),
      defaultMessage: () => `$property must be ${realDate()}`,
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

/** Only for a new request: a stored one may be sent again after New Year. */
export function outOfRange(dto: CreateRequestDto): string | undefined {
  const { first, last } = range();
  for (const field of ['startDate', 'endDate'] as const)
    if (dto[field] < first || dto[field] > last)
      return `${field} must be ${realDate()}`;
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
