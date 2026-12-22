import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

function queries(execute) {
  return {
    all: (sql, ...params) => execute(sql, params, 'all'),
    get: (sql, ...params) => execute(sql, params, 'get'),
    run: (sql, ...params) => execute(sql, params, 'run')
  };
}

export function localDatabase(path, schema) {
  const db = new DatabaseSync(path);
  db.exec(schema);
  const direct = queries((sql, params, method) => db.prepare(sql)[method](...params));
  let pending = Promise.resolve();
  function enqueue(work) {
    const result = pending.then(work);
    pending = result.catch(() => {});
    return result;
  }
  return {
    ...queries((sql, params, method) => enqueue(() => direct[method](sql, ...params))),
    transaction: work => enqueue(async () => {
      db.exec('BEGIN IMMEDIATE');
      try {
        await work(direct);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    })
  };
}

export async function postgresDatabase(connectionString, ca) {
  const url = new URL(connectionString);
  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith('ssl') || key === 'uselibpqcompat') url.searchParams.delete(key);
  }
  const pool = new pg.Pool({
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
    max: 4,
    connectionTimeoutMillis: 8000
  });
  pool.on('error', error => console.error('Conexión PostgreSQL interrumpida:', error.code));
  const initialized = new WeakSet();
  async function withClient(work) {
    const client = await pool.connect();
    try {
      if (!initialized.has(client)) {
        await client.query('SET search_path TO marcacion_campo, pg_catalog');
        initialized.add(client);
      }
      return await work(client);
    } finally {
      client.release();
    }
  }
  async function execute(client, sql, params, method) {
    let index = 0;
    const result = await client.query(sql.replace(/\?/g, () => '$'+ ++index), params);
    if (method === 'all') return result.rows;
    if (method === 'get') return result.rows[0];
    return { changes: result.rowCount };
  }
  try {
    await withClient(client => client.query('SELECT 1 FROM marcacion_campo.recurring_times, marcacion_campo.audit_log LIMIT 0'));
  } catch (error) {
    await pool.end();
    throw error;
  }
  return {
    ...queries((sql, params, method) => withClient(client => execute(client, sql, params, method))),
    transaction: work => withClient(async client => {
      await client.query('BEGIN');
      try {
        await work(queries((sql, params, method) => execute(client, sql, params, method)));
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    })
  };
}

