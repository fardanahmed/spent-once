const EventEmitter = require('events/');

/** In Node this is a class in the old style: other classes call it as a function. */
function Stream() {
  EventEmitter.call(this);
}
Object.setPrototypeOf(Stream.prototype, EventEmitter.prototype);

module.exports = Object.assign(
  Stream,
  require('unenv/runtime/node/stream/index'),
);
