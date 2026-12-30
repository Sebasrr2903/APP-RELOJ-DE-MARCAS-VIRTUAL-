import { equipmentTarget, readEquipment } from './equipment.mjs';
import { canSupervise } from './users.mjs';
import { record, cutoff } from './audit.mjs';
import { db } from './connection.mjs';
import { fail } from './errors.mjs';

const now = () => new Date().toISOString();

// Mantener compatibilidad con las marcas anteriores y las bases ya instaladas.
function readNotes(reason) {
  if (reason?.startsWith('notes:v1:')) {
    try {
      const [incident, observation] = JSON.parse(reason.slice(9));
      if (typeof incident === 'string' && typeof observation === 'string') return {reason:incident, observation};
    } catch {} // Texto libre de una marca anterior.
  }
  return {reason, observation:''};
}

export async function listMarks(user) {
  const supervisor = canSupervise(user);
  const marks = supervisor
    ? await db.all(`SELECT m.*, a.ip AS "markIp", a.source AS "ipSource", a.target AS "equipmentData"
        FROM marks m LEFT JOIN audit_log a
          ON a.mark=m.id AND a.action=m.kind AND a.actor=m.owner AND a.occurred>=?
        ORDER BY m.received DESC`,cutoff())
    : await db.all('SELECT * FROM marks WHERE owner=? ORDER BY received DESC',user.name);
  return Promise.all(marks.map(async ({equipmentData,...mark}) => ({...mark,...readNotes(mark.reason),gpsVerified:false,
    ...(supervisor ? {equipment:readEquipment(equipmentData)} : {}),
    events:await db.all("SELECT id,actor,date,action,CASE WHEN action='Adjunto' THEN NULL ELSE reason END AS reason FROM events WHERE mark=? ORDER BY id",mark.id)})));
}

export async function createMark(user,data,info,receivedAt=now()) {
  if (!/^[a-f0-9-]{36}$/.test(data.id) || !['Entrada','Salida'].includes(data.kind)) {
    throw fail(400,'La marca es inválida.');
  }
  if (await db.get('SELECT 1 FROM marks WHERE id=? AND owner=?',data.id,user.name)) return false;
  const reason = String(data.reason ?? '').trim().slice(0,500);
  const photo = typeof data.photo === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(data.photo)
    ? data.photo : null;
  const validLocation = Number.isFinite(data.lat) && Math.abs(data.lat)<=90
    && Number.isFinite(data.lon) && Math.abs(data.lon)<=180
    && Number.isFinite(data.accuracy) && data.accuracy>=0;
  if ((!photo || !validLocation) && !reason) throw fail(400,'Capturá la evidencia o explicá la excepción.');
  const observation = String(data.observation ?? '').trim().slice(0,350);
  const notes = observation || reason.startsWith('notes:v1:')
    ? 'notes:v1:' + JSON.stringify([reason, observation]) : reason;
  const target = equipmentTarget(data.equipment);
  let inserted = false;
  await db.transaction(async tx => {
    const created = await tx.run(`INSERT INTO marks (id,owner,kind,captured,received,site,device,lat,lon,accuracy,photo,reason)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,data.id,user.name,data.kind,receivedAt,
        receivedAt,String(data.site??'').slice(0,120), data.device === 'Celular' ? 'Celular' : 'Laptop',
        validLocation ? data.lat : null, validLocation ? data.lon : null,
        validLocation ? data.accuracy : null,photo,notes);
    if (!created.changes && !await tx.get('SELECT 1 FROM marks WHERE id=? AND owner=?',data.id,user.name)) {
      throw fail(409,'La marca ya existe.');
    }
    inserted = Boolean(created.changes);
    if (inserted) await record(info,user.name,data.kind,{mark:data.id,target,occurred:receivedAt},tx);
  });
  return inserted;
}

export async function reviewMark(user,data,info) {
  const supervisor = canSupervise(user);
  const mark = await db.get('SELECT * FROM marks WHERE id=?',String(data.id));
  if (!mark || (!supervisor && mark.owner !== user.name)) throw fail(404,'Marca no encontrada.');
  const reason = data.action === 'Aprobar'
    ? 'Aprobación manual sin GPS verificable.'
    : String(data.reason??'').trim().slice(0,500);
  const states = { Aprobar:'Aprobada', Rechazar:'Rechazada', Aclarar:'Requiere aclaración', Responder:'Pendiente de revisión' };
  const allowed = supervisor ? ['Aprobar','Rechazar','Aclarar'] : ['Responder'];
  const expected = supervisor ? 'Pendiente de revisión' : 'Requiere aclaración';
  if (!supervisor && data.action !== 'Responder') throw fail(403,'Solo supervisión o administración puede revisar marcas.');
  if (!allowed.includes(data.action) || (data.action !== 'Aprobar' && !reason)) throw fail(400,'Indicá el motivo.');
  if (data.file != null) {
    if (data.action !== 'Responder') throw fail(400,'Solo las respuestas admiten adjuntos.');
    validateFile(data.file);
  }
  if (mark.status !== expected) throw fail(409,'La marca cambió de estado. Actualizá la lista.');
  await db.transaction(async tx => {
    const changed = await tx.run('UPDATE marks SET status=? WHERE id=? AND status=?',states[data.action],mark.id,expected);
    if (!changed.changes) throw fail(409,'La marca cambió de estado. Actualizá la lista.');
    await tx.run('INSERT INTO events (mark,actor,date,action,reason) VALUES (?,?,?,?,?)',mark.id,user.name,now(),data.action,reason);
    if (data.file) await tx.run('INSERT INTO events (mark,actor,date,action,reason) VALUES (?,?,?,?,?)',
      mark.id,user.name,now(),'Adjunto',data.file);
    await record(info,user.name,data.action,{mark:mark.id,target:mark.owner},tx);
  });
}

function validateFile(file) {
  const prefix = typeof file==='string' && /^data:(image\/jpeg|image\/png|application\/pdf);base64,/.exec(file);
  if (prefix) {
    const payload = file.slice(prefix[0].length);
    const bytes = Buffer.from(payload,'base64');
    const magic = {'image/jpeg':'ffd8ff','image/png':'89504e470d0a1a0a','application/pdf':'255044462d'};
    if (bytes.length<=1048576 && bytes.toString('base64')===payload &&
        bytes.subarray(0,8).toString('hex').startsWith(magic[prefix[1]])) return;
  }
  throw fail(400,'Adjuntá un JPG, PNG o PDF válido de hasta 1 MB.');
}

export async function attachment(user,id) {
  const row=await db.get("SELECT e.reason,m.owner FROM events e JOIN marks m ON m.id=e.mark WHERE e.id=? AND e.action='Adjunto'",id);
  if (!row || (!canSupervise(user) && row.owner!==user.name)) throw fail(404,'Adjunto no encontrado.');
  return {file:row.reason};
}

export async function inboxVersion(user) {
  const sql='SELECT MAX(e.id) AS version FROM events e JOIN marks m ON m.id=e.mark';
  return canSupervise(user) ? db.get(sql) : db.get(sql+' WHERE m.owner=?',user.name);
}
