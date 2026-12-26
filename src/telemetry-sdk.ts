import { logs, SeverityNumber } from '@opentelemetry/api';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { NestInstrumentation } from '@opentelemetry/instrumentation-nestjs-core';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { ConsoleLogger, Logger, LogLevel } from '@nestjs/common';
import { inspect } from 'node:util';

const SEVERITY: Record<LogLevel, SeverityNumber> = {
  verbose: SeverityNumber.TRACE,
  debug: SeverityNumber.DEBUG,
  log: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
  fatal: SeverityNumber.FATAL,
};

/** Prints as before, and sends the same line. The id of the trace it belongs to is added on the way. */
class SendingLogger extends ConsoleLogger {
  protected printMessages(
    messages: unknown[],
    context = '',
    level: LogLevel = 'log',
    ...rest: [('stdout' | 'stderr')?, unknown?]
  ) {
    super.printMessages(messages, context, level, ...rest);
    for (const message of messages) {
      logs.getLogger('spent-once').emit({
        severityNumber: SEVERITY[level],
        severityText: level,
        body: typeof message === 'string' ? message : inspect(message),
        attributes: { context },
      });
    }
  }
}

const sdk = new NodeSDK({
  serviceName: 'spent-once',
  instrumentations: [
    new HttpInstrumentation({
      // Asked every few seconds, and nothing to look at later.
      ignoreIncomingRequestHook: ({ url }) => url === '/health',
    }),
    new UndiciInstrumentation(),
    new NestInstrumentation(),
    // Only as part of something else. The numbers ask the database every few seconds, and that is no trace of its own.
    new PgInstrumentation({ requireParentSpan: true }),
  ],
});
sdk.start();
Logger.overrideLogger(new SendingLogger());
// The app has finished. What was not sent yet goes out now.
process.once('beforeExit', () => void sdk.shutdown());
