import EventEmitter from 'events/';

export * from 'unenv/runtime/node/http/index';

/** Nest makes a server at the start. Nobody listens on it here, the requests come from the page. */
export const createServer = () => new EventEmitter();
