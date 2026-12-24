export * from 'unenv/runtime/node/util/index';

export const types = {
  isTypedArray: (value) =>
    ArrayBuffer.isView(value) && !(value instanceof DataView),
};
