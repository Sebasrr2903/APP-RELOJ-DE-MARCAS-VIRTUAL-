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
// Admin is reserved. Never give an existing employee administrative privileges.
const adminSecret = process.env.MARCACION_ADMIN;
if (adminSecret) {
  if (adminSecret.trim().length < 12 || adminSecret.length > 128 || users.some(u=>u.password===adminSecret)) {
    throw new Error('MARCACION_ADMIN debe tener de 12 a 128 caracteres y ser distinta de las otras claves.');
  }
  if (await db.get('SELECT 1 FROM staff WHERE lower(name)=lower(?)','Admin')) {
    console.warn('Acceso administrativo deshabilitado: ya existe personal con el nombre Admin.');
  } else {
    users.push({name:'Admin',role:'admin',password:adminSecret});
  }
}

export const canSupervise = user => ['supervision','admin'].includes(user?.role);

const same = (a,b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x,y);
};

export async function authenticate(data) {
  const name = String(data.name).trim();
  const password = String(data.password ?? '');
  const builtIn = users.find(item => item.name.toLowerCase() === name.toLowerCase());
  const staff = await db.get("SELECT * FROM staff WHERE hash<>'' AND lower(name)=lower(?)",name);
  const account = builtIn ?? (staff && {name:staff.name,role:staff.role==='supervision'?'supervision':'personal'});
  if (password.length > 128 || !account || !(builtIn
    ? same(password,builtIn.password)
    : same(scryptSync(password,staff.salt,64).toString('hex'),staff.hash))) {
    throw fail(401,'Cuenta o contraseña incorrecta.');
  }
  return { name: account.name, role: account.role };
}

// Render puede desplegar el código antes de que se aplique migracion-roles.sql.
async function hasStaffRoles() {
  if (!process.env.DATABASE_URL) return true;
  return Boolean(await db.get(`SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid='marcacion_campo.staff'::regclass AND attname='role' AND NOT attisdropped`));
}

export async function listTeam() {
  const rows = await db.all(await hasStaffRoles()
    ? "SELECT name FROM staff WHERE hash<>'' AND role='personal' ORDER BY name"
    : "SELECT name FROM staff WHERE hash<>'' ORDER BY name");
  return [users[0].name,...rows.map(item => item.name)];
}

export async function resolveOwner(name) {
  if (name === users[0].name) return name;
  const query = await hasStaffRoles()
    ? "SELECT name FROM staff WHERE hash<>'' AND role='personal' AND lower(name)=lower(?)"
    : "SELECT name FROM staff WHERE hash<>'' AND lower(name)=lower(?)";
  return (await db.get(query,String(name)))?.name;
}

export async function listAccounts() {
  const builtIn = users.map(({name,role})=>({name,role}));
  const query = await hasStaffRoles()
    ? "SELECT name,role FROM staff WHERE hash<>'' ORDER BY name"
    : "SELECT name,'personal' AS role FROM staff WHERE hash<>'' ORDER BY name";
  return [...builtIn,...await db.all(query)];
}

export async function createUser(data,user,info) {
  const role = data.role === undefined ? 'personal' : data.role;
  if (!['personal','supervision'].includes(role)) throw fail(400,'Seleccioná Empleado o Supervisor.');
  if (!canSupervise(user) || (role==='supervision' && user.role!=='admin')) {
    throw fail(403,'Solo Admin puede crear supervisores.');
  }
  const name = String(data.name ?? '').trim();
  const password = String(data.password ?? '');
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._@-]{1,79}$/u.test(name) || password.length < 10 || password.length > 128) {
    throw fail(400,'Ingresá un usuario válido y una contraseña de 10 a 128 caracteres.');
  }
  if (name.toLowerCase()==='admin' || users.some(account => account.name.toLowerCase() === name.toLowerCase())
    || await db.get('SELECT 1 FROM staff WHERE lower(name)=lower(?)',name)) {
    throw fail(409,'Ya existe ese usuario.');
  }
  const withRoles = await hasStaffRoles();
  if (!withRoles && role==='supervision') {
    throw fail(409,'Para crear supervisores falta aplicar migracion-roles.sql en PostgreSQL.');
  }
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password,salt,64).toString('hex');
  await db.transaction(async tx => {
    const created = withRoles
      ? await tx.run('INSERT INTO staff (name,salt,hash,role) VALUES (?,?,?,?) ON CONFLICT DO NOTHING',name,salt,hash,role)
      : await tx.run('INSERT INTO staff (name,salt,hash) VALUES (?,?,?) ON CONFLICT DO NOTHING',name,salt,hash);
    if (!created.changes) throw fail(409,'Ya existe ese usuario.');
    await record(info,user.name,role==='supervision'?'Alta de supervisor':'Alta de personal',{target:name},tx);
  });
  return { name,role };
}

// Una cuenta eliminada conserva el identificador para que otra persona no herede sus marcas.
export async function sessionActive(user) {
  if (users.some(account=>account.name===user.name && account.role===user.role)) return true;
  return Boolean(await db.get("SELECT 1 FROM staff WHERE name=? AND hash<>''",user.name));
}

export async function removeEmployee(data,user,info) {
  if (!canSupervise(user)) throw fail(403,'No tenés permiso para eliminar empleados.');
  const name = typeof data?.name==='string' ? data.name.trim() : '';
  if (!name) throw fail(400,'Seleccioná un empleado.');
  if (['equipo','ivania','admin',user.name.toLowerCase()].includes(name.toLowerCase())) {
    throw fail(403,'No se puede eliminar esta cuenta.');
  }
  await db.transaction(async tx=>{
    const account=await tx.get("SELECT * FROM staff WHERE name=? AND hash<>''",name);
    if (!account) throw fail(404,'El empleado no existe o ya fue eliminado.');
    if (account.role!==undefined && account.role!=='personal') {
      throw fail(403,'Solo se pueden eliminar cuentas de empleados.');
    }
    const sql=account.role===undefined
      ? "UPDATE staff SET salt='',hash='' WHERE name=? AND hash<>''"
      : "UPDATE staff SET salt='',hash='' WHERE name=? AND hash<>'' AND role='personal'";
    const result=await tx.run(sql,account.name);
    if (!result.changes) throw fail(409,'La cuenta cambió. Actualizá la lista.');
    await record(info,user.name,'Eliminación de empleado',{target:account.name},tx);
  });
}
