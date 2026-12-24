export * from 'unenv/runtime/node/fs/index';

/** There are no files here. The static file handler then passes the request on. */
export const stat = (path, done) =>
  done(Object.assign(new Error(`No file ${path}`), { code: 'ENOENT' }));
