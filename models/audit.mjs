import { readEquipment } from './equipment.mjs';
import { db } from './connection.mjs';

export const cutoff = () => new Date(Date.now()-90*86400000).toISOString();
const prune = () => db.run('DELETE FROM audit_log WHERE occurred < ?',cutoff());
await prune();
setInterval(()=>prune().catch(error=>console.error('Limpieza de auditoría',error.code)),3600000).unref();

export async function record(info,actor,action,{mark=null,target=null,occurred=new Date().toISOString()}={},tx=db) {
  await tx.run(`INSERT INTO audit_log (occurred,actor,action,ip,source,device,browser,mark,target)
    VALUES (?,?,?,?,?,?,?,?,?)`,occurred,actor,action,info.ip,info.source,
    info.device,info.browser,mark,target);
}

export function annotate(rows) {
  const computers = new Map(), previous = new Map(), networks = new Map(), failures = new Map(), entries = new Map();
  for (const row of rows) {
    row.alerts = [];
    const {ip,actor,action,occurred} = row;
    if (action==='Entrada' || action==='Salida') {
      row.equipment=readEquipment(row.target);
      if (row.equipment) {
        row.target=null;
        const name=row.equipment.host.toUpperCase();
        if (computers.has(actor) && computers.get(actor)!==name) row.alerts.push('Cambio de nombre de equipo');
        computers.set(actor,name);
      }
    }
    const time = Date.parse(occurred);
    if (action === 'Acceso fallido') {
      for (const key of [ip && 'ip:'+ip,actor && 'user:'+actor.toLowerCase()].filter(Boolean)) {
        const times = (failures.get(key)||[]).filter(t=>time-t<=600000);
        times.push(time);
        failures.set(key,times.slice(-3));
        if (times.length>=3 && !row.alerts.length) row.alerts.push('Accesos fallidos repetidos');
      }
      continue;
    }
    if (!ip) {
      if (action==='Entrada' || action==='Salida') entries.delete(actor);
      continue;
    }
    if (previous.get(actor)===ip) row.usual = true;
    previous.set(actor,ip);
    if (!['Entrada','Salida'].includes(action)) continue;
    if (action==='Entrada') entries.set(actor,ip);
    else {
      if (entries.has(actor) && entries.get(actor)!==ip) row.alerts.push('Cambio de IP en jornada');
      entries.delete(actor);
    }
    const key = new Date(time-6*3600000).toISOString().slice(0,10)+'|'+ip;
    const group = networks.get(key) || [];
    group.push(row);
    networks.set(key,group);
  }
  for (const group of networks.values()) {
    if (new Set(group.map(r=>r.actor)).size>1) {
      for (const row of group) row.alerts.push('IP compartida');
    }
  }
  return rows.reverse();
}

export async function listAudit() {
  const rows = await db.all(`SELECT a.*,m.lat,m.lon,m.accuracy FROM audit_log a
    LEFT JOIN marks m ON m.id=a.mark WHERE a.occurred>=? ORDER BY a.occurred,a.id`,cutoff());
  return annotate(rows);
}
