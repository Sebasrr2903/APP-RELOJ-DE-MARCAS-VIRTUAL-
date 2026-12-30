import { employeeReminders } from '../models/reminders.mjs';
import { randomBytes } from 'node:crypto';
import { fail } from '../models/errors.mjs';
import { canSupervise, authenticate, listTeam, listAccounts, createUser, removeEmployee, sessionActive } from '../models/users.mjs';
import { listSchedules, listRecurring, saveSchedule, saveRecurring, removeSchedule } from '../models/schedules.mjs';
import { attachment, inboxVersion, listMarks, createMark, reviewMark } from '../models/marks.mjs';

import { requestInfo, auditHistory } from './auditController.mjs';
import { record } from '../models/audit.mjs';

const sessions = new Map();

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_500_000) throw fail(413,'El archivo supera el tamaño permitido.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw fail(400,'Solicitud inválida.'); }
}

export async function handleApi(req,res,path,json) {
  const receivedAt = new Date().toISOString();
  const info = requestInfo(req);
  // Comprobación de la solicitud actual. No devuelve la IP ni genera una marca.
  if (req.method==='GET' && path==='/api/connection-status') {
    return json(200,{detected:Boolean(info.ip),source:info.source});
  }
  const cookie = req.headers.cookie?.match(/(?:^|;\s*)marcacion=([a-f0-9]+)/)?.[1];
  const session = sessions.get(cookie);
  const user = session?.expires > Date.now() ? session.user : undefined;
  if (req.method === 'POST' && req.headers['content-type'] !== 'application/json') {
    throw fail(415,'Formato de solicitud inválido.');
  }
  const cookieFlags = '; HttpOnly; SameSite=Strict; Path=/' + (process.env.MARCACION_HTTPS === '1' ? '; Secure' : '');
  if (path === '/api/login' && req.method === 'POST') {
    const data = await body(req);
    let account;
    try {
      account = await authenticate(data);
    } catch (error) {
      if (error.status === 401) {
        await record(info,String(data.name ?? '').trim().slice(0,80),'Acceso fallido');
      }
      throw error;
    }
    await record(info,account.name,'Inicio de sesión');
    const token = randomBytes(32).toString('hex');
    sessions.set(token,{user:account,expires:Date.now()+8*3600_000});
    res.setHeader('Set-Cookie','marcacion='+token+cookieFlags+'; Max-Age=28800');
    return json(200,{name:account.name,role:account.role});
  }
  if (!user || !await sessionActive(user)) {
    sessions.delete(cookie);
    throw fail(401,'Iniciá sesión.');
  }
  if (path === '/api/logout' && req.method === 'POST') {
    await record(info,user.name,'Cierre de sesión');
    sessions.delete(cookie);
    res.setHeader('Set-Cookie','marcacion=; Max-Age=0'+cookieFlags);
    return json(200,{});
  }
  if (path === '/api/me' && req.method === 'GET') return json(200,{name:user.name,role:user.role});
  const supervisor = canSupervise(user);

  const route = req.method + ' ' + path;
  if (route==='GET /api/inbox') return json(200,await inboxVersion(user));
  if (req.method==='GET' && /^\/api\/attachment\/\d+$/.test(path)) return json(200,await attachment(user,path.split('/').pop()));
  if (route === 'GET /api/reminders') {
    if (user.role!=='personal') throw fail(403,'Solo para empleados.');
    return json(200,await employeeReminders(user));
  }
  if (route === 'GET /api/audit') return json(200,await auditHistory(user));
  if (route === 'POST /api/team/delete') {
    await removeEmployee(await body(req),user,info);
    return json(200,{});
  }
  if (path === '/api/accounts') {
    if (user.role !== 'admin') throw fail(403,'Acceso exclusivo de administración.');
    if (req.method === 'GET') return json(200,await listAccounts());
    if (req.method === 'POST') return json(201,await createUser(await body(req),user,info));
  }
  if (supervisor) {
    switch (route) {
      case 'GET /api/team': return json(200,await listTeam());
      case 'POST /api/team': return json(201,await createUser(await body(req),user,info));
      case 'GET /api/recurring': return json(200,await listRecurring());
      case 'POST /api/recurring':
        await saveRecurring(await body(req),user,info);
        return json(200,{});
      case 'POST /api/schedules/delete':
      case 'POST /api/recurring/delete':
        await removeSchedule(await body(req),user,info,path === '/api/recurring/delete');
        return json(200,{});
      case 'POST /api/schedules':
        await saveSchedule(await body(req),user,info);
        return json(200,{});
    }
  } else if (route === 'POST /api/marks') {
    const created = await createMark(user,await body(req),info,receivedAt);
    return json(created ? 201 : 200,{});
  }

  switch (route) {
    case 'GET /api/schedules': return json(200,await listSchedules(user));
    case 'GET /api/marks': return json(200,await listMarks(user));
    case 'POST /api/review':
      await reviewMark(user,await body(req),info);
      return json(200,{});
    default: return json(404,{message:'Página no encontrada.'});
  }
}
