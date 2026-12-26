// Loaded before the app (`node --require`): the SDK has to be there before http and pg are.
// Loading it takes a moment, so it stays away when there is no place to send to.
// eslint-disable-next-line @typescript-eslint/no-require-imports
if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT) require('./telemetry-sdk');
