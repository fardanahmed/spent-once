import { metrics, SpanStatusCode, trace } from '@opentelemetry/api';
import type { RequestStatus } from './request.entity';

// Without telemetry.ts all of this does nothing.
const meter = metrics.getMeter('spent-once');

export interface Waiting {
  pending: number;
  unclear: number;
  people: number;
  /** How long the first of them has waited, in seconds. 0 when nobody waits. */
  longest: number;
  needPerson: number;
}

const open = meter.createObservableGauge('leave_requests.open', {
  description: 'Requests without an answer, by state',
});
const people = meter.createObservableGauge('leave_requests.people_waiting', {
  description: 'People with a request that has no answer',
});
const longest = meter.createObservableGauge('leave_requests.longest_wait', {
  description: 'How long the first of them has waited',
  unit: 's',
});
const needPerson = meter.createObservableGauge('leave_requests.need_person', {
  description: 'Requests without an answer for over an hour',
});

/** Who waits is read from the database each time, so a restart loses nothing. */
export function watch(read: () => Promise<Waiting>) {
  meter.addBatchObservableCallback(
    async (numbers) => {
      const now = await read();
      numbers.observe(open, now.pending, { state: 'pending' });
      numbers.observe(open, now.unclear, { state: 'unclear' });
      numbers.observe(people, now.people);
      numbers.observe(longest, now.longest);
      numbers.observe(needPerson, now.needPerson);
    },
    [open, people, longest, needPerson],
  );
}

const calls = meter.createHistogram('hr.booking.duration', {
  description: 'Calls to the HR system to book days, by answer',
  unit: 's',
  // A call is given up after 2 seconds.
  advice: { explicitBucketBoundaries: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 1.9, 5] },
});
const silent = meter.createGauge('hr.silent', {
  description: '1 when the last call got no clear answer',
});
const ANSWER = {
  APPROVED: 'booked',
  REJECTED: 'refused',
  UNCLEAR: 'no clear answer',
};

export function countCall(
  status: Exclude<RequestStatus, 'PENDING'>,
  start: number,
) {
  calls.record((performance.now() - start) / 1000, { answer: ANSWER[status] });
  silent.record(status === 'UNCLEAR' ? 1 : 0);
  if (status === 'UNCLEAR')
    trace.getActiveSpan()?.setStatus({ code: SpanStatusCode.ERROR });
}

/** The id is on every try, so one search finds them all, hours apart. */
export function asOneTry<T>(id: string, ask: () => Promise<T>): Promise<T> {
  return trace
    .getTracer('spent-once')
    .startActiveSpan(
      'ask the HR system',
      { attributes: { 'leave_request.id': id } },
      async (span) => {
        try {
          return await ask();
        } finally {
          span.end();
        }
      },
    );
}
