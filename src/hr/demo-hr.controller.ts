import { Body, Controller, Get, HttpCode, Post, Res } from '@nestjs/common';
import { IsIn } from 'class-validator';
import type { Response } from 'express';
import type { HrBalance } from './hr-client';

const MODES = ['answers', 'hangs-up', 'slow', 'down'] as const;

class ModeDto {
  @IsIn(MODES)
  mode: (typeof MODES)[number];
}

class BookingDto {
  reference: string;
  employeeId: string;
  locationId: string;
  days: number;
}

const START: HrBalance[] = [
  { employeeId: 'amir', locationId: 'lahore', days: 12 },
  { employeeId: 'sana', locationId: 'lahore', days: 4 },
  { employeeId: 'sana', locationId: 'dubai', days: 9 },
];

/** A pretend HR system on real HTTP, with the ways a real one fails. In memory. */
@Controller('demo-hr')
export class DemoHrController {
  private mode: ModeDto['mode'] = 'answers';
  private balances = structuredClone(START);
  private bookings = new Map<string, BookingDto>();

  @Get('balances')
  getBalances(@Res() res: Response) {
    if (this.mode === 'down') return res.destroy();
    return res.json(this.balances);
  }

  @Get('state')
  state() {
    return {
      mode: this.mode,
      balances: this.balances,
      bookings: [...this.bookings.values()],
    };
  }

  @Post('mode')
  @HttpCode(200)
  setMode(@Body() { mode }: ModeDto) {
    this.mode = mode;
    return { mode };
  }

  @Post('bookings')
  async book(@Body() body: Record<string, unknown>, @Res() res: Response) {
    const booking = body as unknown as BookingDto;
    if (this.mode === 'down') return res.destroy();
    const reason = this.write(booking);
    if (this.mode === 'hangs-up') return res.destroy();
    if (this.mode === 'slow') await new Promise((r) => setTimeout(r, 3000));
    return reason
      ? res.status(422).json({ booked: false, reason })
      : res.status(201).json({ booked: true });
  }

  private write(booking: BookingDto): string | undefined {
    if (this.bookings.has(booking.reference)) return;
    const row = this.balances.find(
      (b) =>
        b.employeeId === booking.employeeId &&
        b.locationId === booking.locationId,
    );
    if (!row) return 'No such person at this location.';
    if (row.days < booking.days) return `Only ${row.days} days left.`;
    row.days -= booking.days;
    this.bookings.set(booking.reference, booking);
  }
}
