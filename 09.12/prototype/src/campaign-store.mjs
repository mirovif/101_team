import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

export function createCampaignStore(databaseUrl = process.env.DATABASE_URL) {
  if (!databaseUrl) return null;
  const uri = new URL(databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(uri.protocol) || uri.pathname.length < 2) throw new Error('Проверьте DATABASE_URL.');
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(uri.hostname);
  const pool = new pg.Pool({
    host: uri.hostname.replace(/^\[|\]$/g, ''),
    port: Number(uri.port || 5432),
    user: decodeURIComponent(uri.username),
    password: decodeURIComponent(uri.password),
    database: decodeURIComponent(uri.pathname.slice(1)),
    max: 3,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    ssl: local ? undefined : { rejectUnauthorized: true },
  });
  let closed;
  return {
    async initialize() {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS pr_campaigns (
          id VARCHAR(32) PRIMARY KEY,
          campaign JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
    },
    async save(campaign) {
      const id = randomBytes(24).toString('base64url');
      await pool.query('INSERT INTO pr_campaigns (id, campaign) VALUES ($1, $2::jsonb)', [id, JSON.stringify(campaign)]);
      return id;
    },
    async find(id) {
      const { rows } = await pool.query('SELECT campaign FROM pr_campaigns WHERE id = $1', [id]);
      const saved = rows[0]?.campaign;
      return typeof saved === 'string' ? JSON.parse(saved) : saved ?? null;
    },
    async mutate(id, expectedRevision, update) {
      const connection = await pool.connect();
      try {
        await connection.query('BEGIN');
        const { rows } = await connection.query('SELECT campaign FROM pr_campaigns WHERE id = $1 FOR UPDATE', [id]);
        const current = rows[0]?.campaign;
        if (!current) throw Object.assign(new Error('Кампания не найдена.'), { code: 'not-found' });
        const revision = current.revision ?? 0;
        if (revision !== expectedRevision) throw Object.assign(new Error('Кампания уже обновлена.'), { code: 'conflict' });
        const changed = update(structuredClone(current));
        if (!changed || typeof changed !== 'object' || Array.isArray(changed) || typeof changed.then === 'function') {
          throw new TypeError('Обновление кампании должно вернуть объект синхронно.');
        }
        const next = { ...changed, revision: revision + 1 };
        await connection.query('UPDATE pr_campaigns SET campaign = $2::jsonb WHERE id = $1', [id, JSON.stringify(next)]);
        await connection.query('COMMIT');
        return next;
      } catch (error) {
        try { await connection.query('ROLLBACK'); }
        catch { /* A closed connection cannot keep the failed transaction open. */ }
        throw error;
      } finally {
        connection.release();
      }
    },
    close() {
      return closed ??= pool.end();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let store;
  try {
    store = createCampaignStore();
    if (!store) throw new Error('DATABASE_URL');
    await store.initialize();
    console.log('Таблица pr_campaigns готова.');
  } catch (error) {
    console.error('Не удалось подготовить PostgreSQL. Проверьте DATABASE_URL, подключение и право CREATE.', error.code ?? '');
    process.exitCode = 1;
  } finally {
    await store?.close();
  }
}
