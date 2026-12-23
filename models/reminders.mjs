import { db } from './connection.mjs';
import { listSchedules } from './schedules.mjs';

const minute = 60000;
const dayMs = 1440 * minute;
const at = (date,time) => Date.parse(date+'T'+time+':00-06:00');

export function reminderPlan(shifts,marks,now=Date.now()) {
  const localDay = new Date(now-6*60*minute).toISOString().slice(0,10);
  const until = at(localDay,'00:00')+14*dayMs;
  const events = [];
  for (const shift of shifts) {
    const start = at(shift.day,shift.start);
    const end = at(shift.day,shift.end)+(shift.end<shift.start ? dayMs : 0);
    for (const [kind,time] of [['Entrada',start],['Salida',end]]) {
      const opening = kind==='Entrada';
      const begin = opening ? start-5*minute : Math.max(start,end-5*minute);
      const expires = opening ? Math.min(start+30*minute,Math.max(start,end-5*minute)) : end+60*minute;
      if (expires<=now || time>=until) continue;
      const done = marks.some(mark=>{
        const stamp = Date.parse(mark.captured);
        return mark.kind===kind && stamp>=(opening ? start-120*minute : start)
          && stamp<(opening ? end : expires);
      });
      if (!done) events.push({kind,time,begin,expires});
    }
  }
  return {now,events:events.sort((a,b)=>a.time-b.time)};
}

export async function employeeReminders(user) {
  const shifts = await listSchedules(user,true);
  const now=Date.now();
  const recent = await db.all('SELECT kind,received AS captured FROM marks WHERE owner=? AND received>=? AND received<=?',
    user.name,new Date(now-3*dayMs).toISOString(),new Date(now+minute).toISOString());
  return reminderPlan(shifts,recent,now);
}
