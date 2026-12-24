export * from 'unenv/runtime/node/crypto/index';

/** Nest only uses a hash to tell its modules apart, so it has to be stable, not strong. */
export const createHash = () => {
  let text = '';
  return {
    update(more) {
      text += more;
      return this;
    },
    digest() {
      let [a, b] = [0x811c9dc5, 0x01000193];
      for (const letter of text) {
        a = Math.imul(a ^ letter.codePointAt(0), 0x01000193);
        b = Math.imul(b ^ a, 0x85ebca6b) + letter.codePointAt(0);
      }
      return [a, b]
        .map((n) => (n >>> 0).toString(16).padStart(8, '0'))
        .join('');
    },
  };
};
