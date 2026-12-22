import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';

Object.assign(process.env, {
  MARCACION_ADMIN:randomUUID(), DATABASE_URL:'', RENDER:'', MARCACION_DB:':memory:', MARCACION_HOST:'127.0.0.1',
  PORT:'0', MARCACION_EQUIPO:'personal-test', MARCACION_IVANIA:'supervisor-test'
});
const { server } = await import('../server.mjs');
if (!server.listening) await once(server,'listening');
test.after(() => server.close());
const base = 'http://127.0.0.1:'+server.address().port;

function client() {
  let cookie = '';
  return async (path,data,status=200) => {
    const response = await fetch(base+'/api/'+path,{
      method:data === undefined ? 'GET' : 'POST',
      headers:{cookie,'x-forwarded-for':'192.0.2.200','content-type':'application/json'},
      body:JSON.stringify(data)
    });
    const result = await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(result));
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return result;
  };
}
test('Vistas y recursos públicos',async () => {
  for (const [path,pattern] of [['/',/styles\.css/],['/styles.css',/body/],['/app.js',/renderPersonal/],['/audit.js',/renderAudit/]]) {
    const response = await fetch(base+path);
    assert.equal(response.status,200);
    assert.match(await response.text(),pattern);
  }
});
test('Sesiones, permisos, horarios y revisión de marcas',async () => {
  const employee = client(), admin = client();
  await employee('me',undefined,401);
  await employee('login',{name:'Equipo',password:'personal-test'});
  await admin('login',{name:'Ivania',password:'supervisor-test'});
  assert.equal((await employee('me')).role,'personal');
  await employee('team',undefined,404);
  await admin('team',{name:'Prueba',password:'prueba-12345'},201);
  assert.deepEqual(await admin('team'),['Equipo','Prueba']);
  const hours = {owner:'Equipo',start:'08:00',end:'17:00'};
  await admin('schedules',{...hours,day:'2026-12-22'});
  await admin('recurring',{...hours,anchor:'2026-12-19',weekdays:[1,2],
    weekendStart:'08:00',weekendEnd:'12:00'});
  assert.equal((await admin('recurring')).length,1);
  assert.ok((await employee('schedules')).some(item=>item.day==='2026-12-22'));
  const id = randomUUID();
  const mark = {id,kind:'Entrada',reason:'Sin ubicación',captured:new Date().toISOString()};
  await employee('marks',mark,201);
  await employee('marks',mark);
  assert.equal((await admin('marks'))[0].gpsVerified,false);
  await employee('review',{id,action:'Aprobar'},403);
  await admin('review',{id,action:'Aclarar',reason:'Detalle'});
  await employee('review',{id,action:'Responder',reason:'Sin señal'});
  assert.equal((await employee('marks'))[0].events.length,2);
  await employee('audit',undefined,403);
  await employee('logout',{});
  const history = await admin('audit');
  assert.equal(history.filter(row=>row.action==='Entrada' && row.mark===id).length,1);
  assert.ok(history.every(row=>row.ip==='127.0.0.1'));
  assert.deepEqual(history.map(row=>row.action).reverse(),[
    'Inicio de sesión','Inicio de sesión','Alta de personal','Horario diario','Horario recurrente',
    'Entrada','Aclarar','Responder','Cierre de sesión'
  ]);
  await employee('me',undefined,401);
});

test('Intentos fallidos, datos mínimos y conservación',async () => {
  const admin = client(), guest = client();
  await guest('audit',undefined,401);
  for (let i=0;i<3;i++) await guest('login',{name:'Equipo',password:'no-guardar'},401);
  await admin('login',{name:'Ivania',password:'supervisor-test'});
  const { db } = await import('../models/connection.mjs');
  await db.run("UPDATE audit_log SET occurred='2000-01-01T00:00:00.000Z' WHERE action='Cierre de sesión'");
  const rows = await admin('audit');
  assert.ok(!rows.some(row=>row.occurred.startsWith('2000')));
  assert.ok(rows.some(row=>row.alerts.includes('Accesos fallidos repetidos')));
  assert.ok(!JSON.stringify(rows).includes('no-guardar'));
});

test('IP directa, proxy y alertas de jornada',async () => {
  const { requestInfo } = await import('../controllers/auditController.mjs');
  const req = {socket:{remoteAddress:'::ffff:127.0.0.1'},headers:{
    'x-forwarded-for':'192.0.2.99, 203.0.113.1, 192.0.2.4',
    'cf-connecting-ip':'203.0.113.1','user-agent':'Android Mobile Chrome/120'
  }};
  assert.equal(requestInfo(req,false).ip,'127.0.0.1');
  assert.equal(requestInfo(req,true).ip,'203.0.113.1');
  assert.equal(requestInfo(req,true).browser,'Chrome');
  req.headers['cf-connecting-ip']='192.0.2.99';
  assert.equal(requestInfo(req,true).ip,null);
  const { annotate } = await import('../models/audit.mjs');
  const event = {actor:'A',action:'Entrada',occurred:new Date().toISOString(),ip:'192.0.2.1'};
  const [exit,other,first] = annotate([{...event},{...event,actor:'B'},
    {...event,action:'Salida',ip:'192.0.2.2'}]);
  assert.ok(exit.alerts.includes('Cambio de IP en jornada'));
  for (const row of [other,first]) assert.ok(row.alerts.includes('IP compartida'));
});

test('Piloto de campo con cuenta individual, entrada, salida y privacidad',async () => {
  const supervisor = client(), person = client(), other = client();
  const account = {name:'Persona Piloto',password:randomUUID()};
  await supervisor('login',{name:'Ivania',password:'supervisor-test'});
  await supervisor('team',account,201);
  await person('login',account);
  await other('login',{name:'Equipo',password:'personal-test'});
  assert.deepEqual(await person('marks'),[]);
  for (const kind of ['Entrada','Salida']) {
    const mark = {id:randomUUID(),kind,device:'Celular',site:'Prueba de campo',
      captured:new Date().toISOString(),reason:'Simulación sin cámara',lat:9.93,lon:-84.08,accuracy:20};
    await person('marks',mark,201);
    await person('marks',mark,200);
  }
  const mine = await person('marks');
  assert.deepEqual(mine.map(m=>m.kind).sort(),['Entrada','Salida']);
  assert.ok(mine.every(m=>m.owner===account.name && !m.gpsVerified && m.status==='Pendiente de revisión'));
  assert.equal((await supervisor('marks')).filter(m=>m.owner===account.name).length,2);
  assert.ok(!(await other('marks')).some(m=>m.owner===account.name));
  const events = (await supervisor('audit')).filter(e=>e.actor===account.name && e.mark);
  assert.equal(events.length,2);
  assert.ok(events.every(e=>e.ip==='127.0.0.1' && mine.some(m=>m.id===e.mark)));
});

test('IP original de la marca solo para supervisión, incluso después de una revisión',async () => {
  const { db } = await import('../models/connection.mjs');
  const admin = client(), employee = client();
  await admin('login',{name:'Ivania',password:'supervisor-test'});
  await employee('login',{name:'Equipo',password:'personal-test'});
  const id = randomUUID();
  await employee('marks',{id,kind:'Entrada',captured:new Date().toISOString(),reason:'Prueba'},201);
  await db.run("UPDATE audit_log SET ip=?,source=? WHERE mark=?",'2001:db8::1','Proxy Render',id);
  await admin('review',{id,action:'Aclarar',reason:'Prueba'});
  const visible = async () => (await admin('marks')).filter(m=>m.id===id);
  const rows = await visible();
  assert.equal(rows.length,1);
  assert.equal(rows[0].markIp,'2001:db8::1');
  assert.equal(rows[0].ipSource,'Proxy Render');
  const own = (await employee('marks')).find(m=>m.id===id);
  assert.ok(!('markIp' in own) && !('ipSource' in own));
  await db.run("UPDATE audit_log SET ip=NULL,source='Origen sin confirmar' WHERE mark=? AND action='Entrada'",id);
  assert.equal((await visible())[0].markIp,null);
  await db.run("UPDATE audit_log SET occurred='2000-01-01T00:00:00.000Z' WHERE mark=?",id);
  assert.equal((await visible())[0].ipSource,null);
});

test('Horarios individuales, cambios de fecha, conflictos y permisos',async () => {
  const admin=client(), employee=client();
  await admin('login',{name:'Ivania',password:'supervisor-test'});
  const account={name:'Prueba Horarios',password:randomUUID()};
  await admin('team',account,201);
  await employee('login',account);
  const shift={owner:account.name,day:'2032-02-29',start:'08:00',end:'17:00'};
  await employee('schedules',shift,404);
  await admin('schedules',{...shift,day:'2031-02-29'},400);
  await admin('schedules',shift);
  await admin('schedules',shift,409);
  assert.deepEqual(await employee('schedules'),[shift]);
  const change={...shift,day:'2032-03-02',start:'09:00',originalDay:shift.day,
    originalStart:shift.start,originalEnd:shift.end};
  const other={...shift,day:'2032-03-03'};
  await admin('schedules',other);
  await admin('schedules',{...change,day:other.day},409);
  await admin('schedules',change);
  await admin('schedules',change,409);
  const current=await employee('schedules');
  assert.deepEqual(current,[{...shift,day:change.day,start:'09:00'},other]);
  await employee('schedules/delete',other,404);
  await admin('schedules/delete',current[0]);
  await admin('schedules/delete',other);
  assert.deepEqual(await employee('schedules'),[]);
  assert.ok((await admin('audit')).some(e=>e.action==='Jornada eliminada' && e.target===account.name));
});

test('Rotaciones por persona, excepción diaria y restauración',async () => {
  const admin=client(), employee=client();
  await admin('login',{name:'Ivania',password:'supervisor-test'});
  const account={name:'Rotaciones',password:randomUUID()};
  await admin('team',account,201);
  await employee('login',account);
  const rule={owner:account.name,anchor:'2020-01-04',weekdays:[1,2,3,4,5],
    start:'08:00',end:'17:00',weekendStart:'08:00',weekendEnd:'12:00',
    times:[{weekday:1,start:'07:30',end:null}]};
  await admin('recurring',rule);
  const monday=(await employee('schedules')).find(r=>new Date(r.day).getUTCDay()===1);
  assert.equal(monday.start,'07:30');
  await admin('recurring',{...rule,end:'16:30'});
  const override={owner:rule.owner,day:monday.day,start:'10:00',end:'13:00'};
  await admin('schedules',override);
  assert.deepEqual((await employee('schedules')).filter(r=>r.day===monday.day),[override]);
  await admin('schedules/delete',override);
  assert.equal((await employee('schedules')).find(r=>r.day===monday.day).end,'16:30');
  await employee('recurring/delete',rule,404);
  await admin('recurring/delete',rule);
  assert.deepEqual(await employee('schedules'),[]);
  assert.ok(!(await admin('recurring')).some(r=>r.owner===rule.owner));
});

test('Ivania y Admin aprueban de forma independiente sin certificar GPS ni permitir autoaprobación',async () => {
  const person=client(), supervisor=client(), admin=client();
  await person('login',{name:'Equipo',password:'personal-test'});
  await supervisor('login',{name:'Ivania',password:'supervisor-test'});
  await admin('login',{name:'Admin',password:'supervisor-test'},401);
  assert.deepEqual(await admin('login',{name:'admin',password:process.env.MARCACION_ADMIN}),
    {name:'Admin',role:'admin'});
  await supervisor('team',{name:'ADMIN',password:randomUUID()},409);
  assert.ok((await admin('team')).includes('Equipo'));
  await admin('recurring');
  await admin('schedules');
  const entry=randomUUID(), exit=randomUUID();
  for (const [id,kind] of [[entry,'Entrada'],[exit,'Salida']]) {
    await person('marks',{id,kind,captured:new Date().toISOString(),reason:'Sin ubicación'},201);
    await person('review',{id,action:'Aprobar',role:'admin'},403);
  }
  await supervisor('review',{id:entry,action:'Aprobar'});
  assert.equal((await person('marks')).find(m=>m.id===exit).status,'Pendiente de revisión');
  await admin('review',{id:entry,action:'Aprobar'},409);
  await admin('review',{id:exit,action:'Aprobar'});
  await supervisor('review',{id:exit,action:'Rechazar',reason:'Cambio'},409);
  const all=await admin('marks'), audit=await admin('audit');
  for (const [id,actor] of [[entry,'Ivania'],[exit,'Admin']]) {
    const mark=all.find(m=>m.id===id);
    assert.equal(mark.status,'Aprobada');
    assert.equal(mark.gpsVerified,false);
    assert.equal(mark.events.length,1);
    assert.equal(mark.events[0].actor,actor);
    assert.match(mark.events[0].reason,/manual sin GPS/);
    assert.ok(audit.some(e=>e.mark===id && e.actor===actor && e.action==='Aprobar'));
  }
});
