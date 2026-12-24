// The part of better-sqlite3 that TypeORM uses, on top of SQLite's own WebAssembly build.
const { default: start } = require('@sqlite.org/sqlite-wasm');

let sqlite;

class Statement {
  constructor(db, sql) {
    this.db = db;
    this.statement = db.prepare(sql);
    this.reader = this.statement.columnCount > 0;
  }
  all(...values) {
    const rows = [];
    try {
      if (values.length) this.statement.bind(values);
      while (this.statement.step()) rows.push(this.statement.get({}));
    } finally {
      this.statement.reset(true);
    }
    return rows;
  }
  run(...values) {
    this.all(...values);
    return {
      changes: this.db.changes(),
      lastInsertRowid: Number(sqlite.capi.sqlite3_last_insert_rowid(this.db)),
    };
  }
}

module.exports = class Database {
  static ready = start().then((loaded) => (sqlite = loaded));
  constructor() {
    this.db = new sqlite.oo1.DB(':memory:');
  }
  prepare(sql) {
    return new Statement(this.db, sql);
  }
  pragma(text) {
    return this.prepare(`PRAGMA ${text}`).all();
  }
  close() {
    this.db.close();
  }
};
