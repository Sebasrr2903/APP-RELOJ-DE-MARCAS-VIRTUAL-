import { record } from './audit.mjs';
import { db } from './connection.mjs';
import { fail } from './errors.mjs';
import { canSupervise, resolveOwner, listTeam } from './users.mjs';

const timesFor = owner => db.all('SELECT weekday,start,"end" FROM recurring_times WHERE owner=? ORDER BY weekday',owner);
const calendarDay = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value+'T00:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0,10) === value ? date : null;
};
const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const dateKey = date => date.toISOString().slice(0,10);

export async function listSchedules(user) {
  const supervisor = canSupervise(user);
  const schedules = supervisor
    ? await db.all('SELECT * FROM schedules ORDER BY day DESC,owner')
    : await db.all('SELECT * FROM schedules WHERE owner=? ORDER BY day DESC',user.name);
  const rules = supervisor ? await db.all('SELECT * FROM recurring')
    : await db.all('SELECT * FROM recurring WHERE owner=?',user.name);
  const active = supervisor ? new Set(await listTeam()) : null;
  const keys = new Set(schedules.map(item => JSON.stringify([item.owner,item.day])));
  const today = calendarDay(new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Costa_Rica'}).format(new Date()));
  const dayMs = 86_400_000;
  for (const rule of rules) {
    if (active && !active.has(rule.owner)) continue;
    const anchor = calendarDay(rule.anchor);
    const times = new Map((await timesFor(rule.owner)).map(item => [item.weekday,item]));
    const firstSaturday = anchor.valueOf() - (anchor.getUTCDay() === 0 ? dayMs : 0);
    for (let offset = 0; offset < 14; offset++) {
      const date = new Date(today.valueOf()+offset*dayMs);
      if (date.valueOf() < firstSaturday - 5*dayMs) continue;
      const weekday = date.getUTCDay();
      const weekend = weekday === 0 || weekday === 6;
      const week = Math.floor((date.valueOf()-firstSaturday)/(7*dayMs));
      const weekendDay = week % 2 === 0 ? anchor.getUTCDay() : (anchor.getUTCDay() === 0 ? 6 : 0);
      if (weekend ? week < 0 || weekday !== weekendDay : !rule.weekdays.includes(String(weekday))) continue;
      const day = dateKey(date);
      if (keys.has(JSON.stringify([rule.owner,day]))) continue;
      const hours = times.get(weekday);
      schedules.push({owner:rule.owner,day,start:weekend ? rule.weekend_start : hours?.start ?? rule.start,
        end:weekend ? rule.weekend_end : hours?.end ?? rule.end,recurring:true});
    }
  }
  return schedules.filter(item=>!active || active.has(item.owner)).sort((a,b) => a.day.localeCompare(b.day)||a.owner.localeCompare(b.owner));
}

export async function listRecurring() {
  const active = new Set(await listTeam());
  const rules = (await db.all('SELECT * FROM recurring ORDER BY owner')).filter(rule=>active.has(rule.owner));
  return Promise.all(rules.map(async rule => ({...rule,times:await timesFor(rule.owner)})));
}

export async function saveRecurring(data,user,info) {
  const owner = await resolveOwner(data.owner);
  const anchor = calendarDay(data.anchor);
  const weekdays = Array.isArray(data.weekdays) ? [...new Set(data.weekdays)].sort().join('') : '';
  if (!owner || !anchor || ![0,6].includes(anchor.getUTCDay()) || !/^[1-5]*$/.test(weekdays)
    || ![data.start,data.end,data.weekendStart,data.weekendEnd].every(time => validTime.test(time))
    || data.start === data.end || data.weekendStart === data.weekendEnd) {
    throw fail(400,'Elegí un sábado o domingo inicial y completá los horarios con horas distintas.');
  }
  const times = data.times ?? [];
  if (!Array.isArray(times) || times.length > 5 || times.some(item => !item
    || !Number.isInteger(item.weekday) || item.weekday < 1 || item.weekday > 5
    || (item.start !== null && !validTime.test(item.start))
    || (item.end !== null && !validTime.test(item.end))
    || (item.start ?? data.start) === (item.end ?? data.end))
    || new Set(times.map(item => item.weekday)).size !== times.length) {
    throw fail(400,'Revisá las horas por día. La entrada y la salida deben ser distintas.');
  }
  await db.transaction(async tx => {
    await tx.run(`INSERT INTO recurring VALUES (?,?,?,?,?,?,?) ON CONFLICT(owner) DO UPDATE SET
    anchor=excluded.anchor,weekdays=excluded.weekdays,start=excluded.start,"end"=excluded."end",
    weekend_start=excluded.weekend_start,weekend_end=excluded.weekend_end`,owner,data.anchor,weekdays,data.start,data.end,data.weekendStart,data.weekendEnd);
    await tx.run('DELETE FROM recurring_times WHERE owner=?',owner);
    for (const item of times) await tx.run('INSERT INTO recurring_times VALUES (?,?,?,?)',owner,item.weekday,item.start,item.end);
    await record(info,user.name,'Horario recurrente',{target:owner},tx);
  });
}

export async function saveSchedule(data,user,info) {
  const owner = await resolveOwner(data.owner);
  const date = String(data.day ?? '');
  if (!owner || !calendarDay(date) || !validTime.test(data.start) || !validTime.test(data.end) || data.start === data.end) {
    throw fail(400,'Seleccioná una persona, fecha y horas distintas.');
  }
  await db.transaction(async tx => {
    if (data.originalDay !== undefined) {
      if (!calendarDay(data.originalDay)) throw fail(400,'Fecha original inválida.');
      const changed = await tx.run(`UPDATE schedules SET day=?,start=?,"end"=?
        WHERE owner=? AND day=? AND start=? AND "end"=?`,
        date,data.start,data.end,owner,data.originalDay,data.originalStart,data.originalEnd);
      if (!changed.changes) throw fail(409,'El horario cambió. Actualizá la lista antes de editar.');
    } else {
      const inserted = await tx.run(`INSERT INTO schedules (owner,day,start,"end") VALUES (?,?,?,?)
        ON CONFLICT(owner,day) DO NOTHING`,owner,date,data.start,data.end);
      if (!inserted.changes) throw fail(409,'Ya existe una jornada para esa fecha. Usá Editar.');
    }
    await record(info,user.name,'Horario diario',{target:owner},tx);
  }).catch(error => {
    if (error.code==='23505' || [1555,2067].includes(error.errcode)) {
      throw fail(409,'Ya existe una jornada en la nueva fecha.');
    }
    throw error;
  });
}

export async function removeSchedule(data,user,info,isRule) {
  const owner = await resolveOwner(data.owner);
  if (!owner || (!isRule && !calendarDay(data.day))) throw fail(400,'Revisá la persona y la fecha.');
  await db.transaction(async tx => {
    let result;
    if (isRule) {
      result = await tx.run('DELETE FROM recurring WHERE owner=? AND anchor=?',owner,data.anchor);
      if (result.changes) await tx.run('DELETE FROM recurring_times WHERE owner=?',owner);
    } else {
      result = await tx.run('DELETE FROM schedules WHERE owner=? AND day=? AND start=? AND "end"=?',
        owner,data.day,data.start,data.end);
    }
    if (!result.changes) throw fail(409,'El horario cambió o ya fue eliminado. Actualizá la lista.');
    await record(info,user.name,isRule ? 'Rotación eliminada' : 'Jornada eliminada',{target:owner},tx);
  });
}
