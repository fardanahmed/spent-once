import shim from 'unenv/runtime/node/process/index';

export { Buffer } from 'unenv/runtime/node/buffer/index';
const out = { write: (text) => console.log(String(text).trim()) };
export const process = Object.create(shim, {
  env: { value: {} },
  stdout: { value: out },
  stderr: { value: out },
});
