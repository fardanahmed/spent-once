// Takes the place of the package pg where there is no server: in the browser, and in the tests on a computer
// without one. It is PostgreSQL all the same, as WebAssembly, but with a single connection.
const { PGlite } = require('@electric-sql/pglite');
const { btree_gist } = require('@electric-sql/pglite/contrib/btree_gist');

const DATE = 1082;
let database;
let free; // Settled when nobody uses the connection.
let pools = 0;

function open(options) {
  free = database = PGlite.create({
    extensions: { btree_gist },
    // A day stays the text it is. As a Date it would move with the time zone.
    parsers: { [DATE]: (day) => day },
    ...options,
  });
  return database;
}

const connection = {
  on() {},
  removeListener() {},
  async query(sql, values) {
    const { rows, affectedRows } = await (await database).query(sql, values);
    return { rows, rowCount: affectedRows };
  },
};

class Pool {
  constructor() {
    pools++;
    if (!database) open();
  }
  on() {}
  /** Like a pool of one: whoever comes second waits until the first is done. */
  connect(done) {
    const turn = free;
    free = new Promise((release) => {
      turn.then(() => done(null, connection, release), done);
    });
  }
  end(done) {
    if (--pools) return done();
    database.then((last) => last.close()).then(() => done(), done);
    database = undefined;
  }
}

// PGlite reads bigint as a number anyway.
const defaults = { set parseInt8(_) {} };

module.exports = { Pool, defaults, open };
