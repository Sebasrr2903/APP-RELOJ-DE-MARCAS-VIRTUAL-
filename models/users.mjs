import { record } from './audit.mjs';
import { db } from './connection.mjs';
import { fail } from './errors.mjs';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const users = [
  { name:'Equipo', role:'personal', password:process.env.MARCACION_EQUIPO },
  { name:'Ivania', role:'supervision', password:process.env.MARCACION_IVANIA }
];
if (users.some(user => !user.password)) {
  throw new Error('Configurá MARCACION_EQUIPO y MARCACION_IVANIA antes de iniciar.');
}
const same = (a,b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x,y);
};

export async function authenticate(data) {
  const name = String(data.name).trim();
  const password = String(data.password ?? '');
  const builtIn = users.find(item => item.name.toLowerCase() === name.toLowerCase());
  const staff = await db.get('SELECT * FROM staff WHERE lower(name)=lower(?)',name);
  const account = builtIn ?? (staff && {name:staff.name,role:'personal'});
  if (password.length > 128 || !account || !(builtIn
    ? same(password,builtIn.password)
    : same(scryptSync(password,staff.salt,64).toString('hex'),staff.hash))) {
    throw fail(401,'Cuenta o contraseña incorrecta.');
  }
  return { name: account.name, role: account.role };
}

export async function listTeam() {
  return [users[0].name,...(await db.all('SELECT name FROM staff ORDER BY name')).map(item => item.name)];
}

export async function resolveOwner(name) {
  if (name === users[0].name) return name;
  return (await db.get('SELECT name FROM staff WHERE lower(name)=lower(?)',String(name)))?.name;
}

export async function createUser(data,user,info) {
  const name = String(data.name ?? '').trim();
  const password = String(data.password ?? '');
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._@-]{1,79}$/u.test(name) || password.length < 10 || password.length > 128) {
    throw fail(400,'Ingresá un usuario válido y una contraseña de 10 a 128 caracteres.');
  }
  if (users.some(account => account.name.toLowerCase() === name.toLowerCase())
    || await db.get('SELECT 1 FROM staff WHERE lower(name)=lower(?)',name)) {
    throw fail(409,'Ya existe ese usuario.');
  }
  const salt = randomBytes(16).toString('hex');
  await db.transaction(async tx => {
    const created = await tx.run('INSERT INTO staff VALUES (?,?,?) ON CONFLICT DO NOTHING',name,salt,scryptSync(password,salt,64).toString('hex'));
    if (!created.changes) throw fail(409,'Ya existe ese usuario.');
    await record(info,user.name,'Alta de personal',{target:name},tx);
  });
  return { name };
}
