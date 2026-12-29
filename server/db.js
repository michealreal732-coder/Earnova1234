'use strict';

const fs = require('fs');
const path = require('path');

const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

/** Normalizes values so the same query works on SQLite and Postgres. */
function norm(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value;
}

/** Postgres uses $1..$n placeholders; queries are written with `?`. */
function toPgPlaceholders(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

function splitStatements(sql) {
  return sql
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

async function createSqlite() {
  const initSqlJs = require('sql.js');
  const wasmDir = path.dirname(require.resolve('sql.js/dist/sql-wasm.wasm'));
  const SQL = await initSqlJs({ locateFile: (file) => path.join(wasmDir, file) });

  const file = process.env.SQLITE_PATH || path.join(process.cwd(), 'data', 'earnova.sqlite');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const database = fs.existsSync(file) ? new SQL.Database(fs.readFileSync(file)) : new SQL.Database();

  let writeChain = Promise.resolve();

  const api = {
    driver: 'sqlite',
    file,
    async all(sql, params = []) {
      const stmt = database.prepare(sql);
      try {
        stmt.bind(params.map(norm));
        const rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        return rows;
      } finally {
        stmt.free();
      }
    },
    async get(sql, params = []) {
      const rows = await api.all(sql, params);
      return rows[0] || null;
    },
    async run(sql, params = []) {
      database.run(sql, params.map(norm));
      const changes = database.getRowsModified();
      await api.persist();
      return { changes };
    },
    async exec(sql) {
      for (const statement of splitStatements(sql)) database.run(statement);
      await api.persist();
    },
    async persist() {
      writeChain = writeChain.then(async () => {
        const tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, Buffer.from(database.export()));
        fs.renameSync(tmp, file);
      });
      return writeChain;
    },
    async close() {
      await writeChain.catch(() => {});
      database.close();
    },
  };

  return api;
}

async function createPostgres() {
  const { Pool } = require('pg');
  const url = new URL(process.env.DATABASE_URL);
  const sslMode = url.searchParams.get('sslmode');
  url.searchParams.delete('sslmode');

  let ssl = false;
  const ca = process.env.SUPABASE_DB_CA_CERT;
  const isLocal = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (!isLocal && sslMode !== 'disable') {
    ssl = ca
      ? { ca: ca.includes('\\n') ? ca.replace(/\\n/g, '\n') : ca, rejectUnauthorized: true }
      : { rejectUnauthorized: true };
  }

  const pool = new Pool({ connectionString: url.toString(), ssl, max: 5 });

  const api = {
    driver: 'postgres',
    async all(sql, params = []) {
      const result = await pool.query(toPgPlaceholders(sql), params.map(norm));
      return result.rows;
    },
    async get(sql, params = []) {
      const rows = await api.all(sql, params);
      return rows[0] || null;
    },
    async run(sql, params = []) {
      const result = await pool.query(toPgPlaceholders(sql), params.map(norm));
      return { changes: result.rowCount };
    },
    async exec(sql) {
      for (const statement of splitStatements(sql)) await pool.query(statement);
    },
    async close() {
      await pool.end();
    },
  };

  return api;
}

let dbPromise = null;

async function getDb() {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = process.env.DATABASE_URL ? await createPostgres() : await createSqlite();
      await db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
      return db;
    })().catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

async function closeDb() {
  if (!dbPromise) return;
  const db = await dbPromise;
  await db.close();
  dbPromise = null;
}

module.exports = { getDb, closeDb };
