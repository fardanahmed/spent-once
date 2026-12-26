import { Injectable } from '@nestjs/common';

export interface HrBalance {
  employeeId: string;
  locationId: string;
  days: number;
}

export interface Booking extends HrBalance {
  /** Our request id. The HR system books each reference once and answers it the same way, however often it is sent. */
  reference: string;
}

export type HrAnswer = { booked: true } | { booked: false; reason: string };

const TIMEOUT_MS = 2000;

@Injectable()
export class HrClient {
  /**
   * Only a clear answer is returned. Everything else throws, because a lost
   * answer says nothing about whether the days were booked.
   */
  async book(booking: Booking): Promise<HrAnswer> {
    const response = await this.call('/bookings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(booking),
    });
    const body = (await response.json()) as {
      booked?: unknown;
      reason?: unknown;
    } | null;
    if (response.ok && body?.booked === true) return { booked: true };
    if (response.status === 422 && typeof body?.reason === 'string') {
      return { booked: false, reason: body.reason };
    }
    throw new Error(`Unclear answer from the HR system: ${response.status}`);
  }

  async balances(): Promise<HrBalance[]> {
    const response = await this.call('/balances');
    const rows = (await response.json()) as HrBalance[];
    const valid =
      response.ok &&
      Array.isArray(rows) &&
      // Nobody at all is a fault over there, not a company without people.
      rows.length > 0 &&
      rows.every(
        (row) =>
          typeof row?.employeeId === 'string' &&
          typeof row.locationId === 'string' &&
          Number.isFinite(row.days),
      );
    if (!valid) throw new Error('The HR system sent balances we cannot read');
    return rows;
  }

  private call(path: string, init?: RequestInit) {
    const base =
      process.env.HR_URL ||
      `http://127.0.0.1:${process.env.PORT ?? 3000}/demo-hr`;
    return fetch(base.replace(/\/$/, '') + path, {
      ...init,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }
}
