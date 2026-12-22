import { randomBytes, scryptSync } from 'node:crypto';
import { localDatabase, postgresDatabase } from './database.mjs';

if (process.env.RENDER && !process.env.DATABASE_URL) {
  throw new Error('Configurá DATABASE_URL para conectar Render con Supabase.');
}
export const db = process.env.DATABASE_URL
  ? await postgresDatabase(process.env.DATABASE_URL, process.env.DATABASE_CA_CERT)
  : localDatabase(process.env.MARCACION_DB || 'marcacion.sqlite', `CREATE TABLE IF NOT EXISTS marks (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL,
  captured TEXT NOT NULL, received TEXT NOT NULL, site TEXT, device TEXT,
  lat REAL, lon REAL, accuracy REAL, photo TEXT, reason TEXT,
  status TEXT NOT NULL DEFAULT 'Pendiente de revisión'
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY, occurred TEXT NOT NULL, actor TEXT NOT NULL,
  action TEXT NOT NULL, ip TEXT, source TEXT NOT NULL, device TEXT NOT NULL,
  browser TEXT NOT NULL, mark TEXT REFERENCES marks(id), target TEXT
);
CREATE INDEX IF NOT EXISTS audit_time ON audit_log (occurred);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, mark TEXT NOT NULL REFERENCES marks(id),
  actor TEXT, date TEXT, action TEXT, reason TEXT
);
CREATE TABLE IF NOT EXISTS staff (
  name TEXT PRIMARY KEY COLLATE NOCASE, salt TEXT NOT NULL, hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'personal' CHECK (role IN ('personal','supervision'))
);
CREATE TABLE IF NOT EXISTS schedules (
  owner TEXT NOT NULL COLLATE NOCASE, day TEXT NOT NULL, start TEXT NOT NULL, "end" TEXT NOT NULL,
  PRIMARY KEY (owner,day)
);
CREATE TABLE IF NOT EXISTS recurring (
  owner TEXT PRIMARY KEY COLLATE NOCASE, anchor TEXT NOT NULL, weekdays TEXT NOT NULL,
  start TEXT NOT NULL, "end" TEXT NOT NULL, weekend_start TEXT NOT NULL, weekend_end TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS recurring_times (
  owner TEXT NOT NULL COLLATE NOCASE, weekday INTEGER NOT NULL, start TEXT, "end" TEXT,
  PRIMARY KEY(owner,weekday)
);`);
if (!process.env.DATABASE_URL && !(await db.all('PRAGMA table_info(staff)')).some(field => field.name === 'role')) {
  await db.run("ALTER TABLE staff ADD COLUMN role TEXT NOT NULL DEFAULT 'personal' CHECK (role IN ('personal','supervision'))");
}
if (!process.env.DATABASE_URL && process.env.MARCACION_DB?.startsWith('piloto') && !(await db.get('SELECT 1 FROM staff LIMIT 1'))) {
  const demoPeople = ['Andrés Mora','Valeria Solís','Diego Vargas','Camila Rojas','María Fernanda','Pablo Jiménez','Sofía Castillo'];
  for (const name of demoPeople) {
    const salt = randomBytes(16).toString('hex');
    await db.run('INSERT INTO staff (name,salt,hash) VALUES (?,?,?) ON CONFLICT DO NOTHING',name,salt,scryptSync('Demo-Prueba-01',salt,64).toString('hex'));
  }
  const demoToday = new Date();
  const demoDate = offset => new Date(demoToday.valueOf() - offset * 86_400_000).toISOString();
  for (const [index, owner] of ['Equipo',...demoPeople].entries()) {
    await db.run('INSERT INTO schedules VALUES (?,?,?,?) ON CONFLICT(owner,day) DO NOTHING',owner,
      new Date(demoToday.valueOf() + (index % 5) * 86_400_000).toISOString().slice(0,10),'08:00',index % 2 ? '17:30' : '17:00');
  }
  for (const [index, owner] of ['Andrés Mora','Valeria Solís','Diego Vargas','Camila Rojas','María Fernanda','Pablo Jiménez'].entries()) {
    const id = randomBytes(16).toString('hex')+'-'+String(index).padStart(4,'0');
    await db.run(`INSERT INTO marks (id,owner,kind,captured,received,site,device,lat,lon,accuracy,photo,reason)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,id,owner,index % 2 ? 'Salida' : 'Entrada',demoDate(index),demoDate(index),
      index % 2 ? 'Cliente corporativo' : 'Oficina Claro',index % 3 ? 'Celular' : 'Laptop',null,null,null,null,'Registro ficticio de demostración. Sin GPS verificable.');
  }
}
