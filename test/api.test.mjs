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

function client(forwarded="192.0.2.200") {
  let cookie = '';
  return async (path,data,status=200) => {
    const response = await fetch(base+'/api/'+path,{
      method:data === undefined ? 'GET' : 'POST',
      headers:{cookie,'x-forwarded-for':forwarded,'content-type':'application/json'},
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
    'x-forwarded-for':'192.0.2.99, 8.8.8.8, 104.16.0.4',
    'cf-connecting-ip':'8.8.8.8','user-agent':'Android Mobile Chrome/120'
  }};
  assert.equal(requestInfo(req,false).ip,'127.0.0.1');
  assert.equal(requestInfo(req,true).ip,'8.8.8.8');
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

test('Admin asigna roles sin habilitar escalamiento ni exponer credenciales',async()=>{
  const admin=client(), supervisor=client(), employee=client();
  const boss={name:'Supervisor Norte',password:randomUUID(),role:'supervision'};
  const worker={name:'Empleado Norte',password:randomUUID(),role:'personal'};
  await admin('login',{name:'Admin',password:process.env.MARCACION_ADMIN});
  await admin('accounts',{...worker,role:'admin'},400);
  for(const account of [boss,worker]){
    assert.deepEqual(await admin('accounts',account,201),{name:account.name,role:account.role});
  }
  await admin('accounts',boss,409);
  const accounts=await admin('accounts');
  assert.ok(accounts.every(row=>Object.keys(row).sort().join(',')==='name,role'));
  assert.ok(accounts.some(a=>a.name===boss.name&&a.role==='supervision'));
  assert.equal((await supervisor('login',{...boss,role:'admin'})).role,'supervision');
  assert.equal((await employee('login',{...worker,role:'supervision'})).role,'personal');
  await supervisor('accounts',undefined,403);
  await supervisor('accounts',{...boss,name:'Supervisor Sur'},403);
  await supervisor('team',{...boss,name:'Supervisor Sur'},403);
  await supervisor('team',{...worker,name:'Empleado Sur'},201);
  await employee('accounts',undefined,403);
  await employee('accounts',{...worker,name:'Empleado Centro'},403);
  await employee('team',{...boss,name:'Supervisor Sur'},404);
  const staff=await supervisor('team');
  assert.ok(staff.includes(worker.name)&&!staff.includes(boss.name));
  await supervisor('schedules',{owner:boss.name,day:'2030-01-01',start:'08:00',end:'17:00'},400);
  const id=randomUUID();
  await employee('marks',{id,kind:'Entrada',reason:'Prueba',captured:new Date().toISOString()},201);
  await supervisor('review',{id,action:'Aprobar'});
  assert.equal((await employee('marks'))[0].status,'Aprobada');
  assert.ok((await admin('audit')).some(e=>e.action==='Alta de supervisor'&&e.target===boss.name&&e.actor==='Admin'));
});

test('Compatibilidad antes de la migración de roles de PostgreSQL',async t=>{
  const {db}=await import('../models/connection.mjs');
  const originalGet=db.get;
  const previous=process.env.DATABASE_URL;
  t.after(()=>{process.env.DATABASE_URL=previous;});
  // La conexión ya es SQLite en memoria. Simulamos solo la consulta al catálogo.
  process.env.DATABASE_URL='simulado';
  t.mock.method(db,'get',(sql,...params)=>sql.includes('pg_catalog.pg_attribute')
    ? undefined : originalGet(sql,...params));
  const admin=client(), worker=client();
  await admin('login',{name:'Admin',password:process.env.MARCACION_ADMIN});
  const account={name:'Prueba previa',password:randomUUID()};
  await admin('accounts',{...account,role:'supervision'},409);
  await admin('accounts',{...account,role:'personal'},201);
  assert.equal((await worker('login',account)).role,'personal');
  assert.ok((await admin('team')).includes(account.name));
  assert.ok((await admin('accounts')).some(a=>a.name===account.name && a.role==='personal'));
  await admin('schedules',{owner:account.name,day:'2030-01-02',start:'09:00',end:'17:00'});
});

test('Baja de empleados con revocación de sesiones y conservación del historial',async()=>{
  const admin=client(), supervisor=client(), employee=client(), second=client();
  const boss={name:'Jefatura de prueba',role:'supervision',password:randomUUID()};
  const worker={name:'Empleado temporal',password:randomUUID()};
  const target={name:worker.name};
  await admin('login',{name:'Admin',password:process.env.MARCACION_ADMIN});
  await admin('accounts',boss,201);
  await supervisor('login',boss);
  await supervisor('team',worker,201);
  await employee('login',worker);
  await second('login',worker);
  const id=randomUUID();
  await employee('marks',{id,kind:'Entrada',reason:'Prueba sin foto',captured:new Date().toISOString()},201);
  const hours={owner:worker.name,day:'2030-03-22',start:'08:00',end:'17:00'};
  await supervisor('schedules',hours);
  await employee('team/delete',target,403);
  for(const name of ['Equipo','Admin','Ivania',boss.name]) {
    await supervisor('team/delete',{name},403);
  }
  await admin('team/delete',{name:boss.name,role:'personal'},403);
  await supervisor('team/delete',target);
  await supervisor('team/delete',target,404);
  await employee('me',undefined,401);
  await second('marks',undefined,401);
  await employee('login',worker,401);
  await admin('accounts',worker,409);
  assert.ok(!(await admin('accounts')).some(a=>a.name===worker.name));
  assert.ok(!(await supervisor('team')).includes(worker.name));
  assert.ok(!(await supervisor('schedules')).some(s=>s.owner===worker.name));
  await supervisor('schedules',hours,400);
  assert.ok((await supervisor('marks')).some(m=>m.id===id));
  const audit=(await admin('audit')).filter(e=>e.action==='Eliminación de empleado' && e.target===worker.name);
  assert.equal(audit.length,1);
  assert.equal(audit[0].actor,boss.name);
  const {db}=await import('../models/connection.mjs');
  assert.ok(await db.get('SELECT 1 FROM schedules WHERE owner=?',worker.name));
  assert.deepEqual({...await db.get('SELECT salt,hash FROM staff WHERE name=?',worker.name)},{salt:'',hash:''});
  await supervisor('team',{...worker,name:'Baja por Admin'},201);
  await admin('team/delete',{name:'Baja por Admin'});
});

test('Render interpreta IPv4 e IPv6 sin exigir la segunda cabecera',async()=>{
  const {requestInfo}=await import('../controllers/auditController.mjs');
  const address=value=>requestInfo({socket:{remoteAddress:'10.0.0.5'},headers:{'x-forwarded-for':value}},true).ip;
  assert.equal(address('8.8.8.8'),'8.8.8.8');
  assert.equal(address('1.1.1.1, 8.8.4.4:443'),'8.8.4.4');
  assert.equal(address('::ffff:8.8.8.8'),'8.8.8.8');
  assert.equal(address('1.1.1.1, 8.8.8.8, 172.64.0.4'),'8.8.8.8');
  assert.equal(address('[2001:4860:4860::8888]:443, 2606:4700::1'),'2001:4860:4860::8888');
  for(const bad of [undefined,'','1.1.1.1, invalid','8.8.8.8,','10.0.0.1','172.64.0.4',
    '::ffff:127.0.0.1','fe80::1%eth0','::1','fd00::1','8.8.8.8:99999']) assert.equal(address(bad),null);
});

test('Render guarda la IP de cada marca y conserva la primera en reintentos',async t=>{
  const before=process.env.RENDER;
  process.env.RENDER='true';
  t.after(()=>{process.env.RENDER=before;});
  const admin=client('8.8.4.4'), wifi=client('8.8.8.8, 104.16.1.4'), mobile=client('2001:4860:4860::8888');
  await admin('login',{name:'Ivania',password:'supervisor-test'});
  for(const c of [wifi,mobile]) await c('login',{name:'Equipo',password:'personal-test'});
  const entry={id:randomUUID(),kind:'Entrada',captured:new Date().toISOString(),reason:'Prueba',ip:'1.1.1.1'};
  const exit={...entry,id:randomUUID(),kind:'Salida'};
  await wifi('marks',entry,201);
  await mobile('marks',entry,200);
  await mobile('marks',exit,201);
  const marks=await admin('marks');
  assert.equal(marks.find(m=>m.id===entry.id).markIp,'8.8.8.8');
  assert.equal(marks.find(m=>m.id===exit.id).markIp,'2001:4860:4860::8888');
  assert.ok((await admin('audit')).find(e=>e.mark===exit.id).alerts.includes('Cambio de IP en jornada'));
  assert.ok((await wifi('marks')).every(m=>!('markIp' in m)));
});

test('Render omite proxies internos al final y no publica la dirección en el diagnóstico',async t=>{
  const before=process.env.RENDER;
  process.env.RENDER='true';
  t.after(()=>{process.env.RENDER=before;});
  const {requestInfo}=await import('../controllers/auditController.mjs');
  const headers={'x-forwarded-for':'1.1.1.1, 8.8.8.8, 104.16.0.1, 172.31.2.8, 10.1.2.3',
    'cf-connecting-ip':'8.8.8.8'};
  const req={headers,socket:{}};
  assert.equal(requestInfo(req).ip,'8.8.8.8');
  const status=await (await fetch(base+'/api/connection-status',{headers})).json();
  assert.deepEqual(status,{detected:true,source:'Render · X-Forwarded-For'});
  headers['cf-connecting-ip']='1.1.1.1';
  assert.equal(requestInfo(req).ip,null);
  delete headers['cf-connecting-ip'];
  headers['x-forwarded-for']='2001:4860:4860::8888, 2606:4700::1, fd00::1';
  assert.equal(requestInfo(req).ip,'2001:4860:4860::8888');
  headers['x-forwarded-for']='1.1.1.1, inválida, 10.0.0.3';
  assert.equal(requestInfo(req).ip,null);
});

test('Ficha Windows opcional, privada, con caducidad y cambio de equipo',async()=>{
  const employee=client(), supervisor=client(), admin=client();
  await employee('login',{name:'Equipo',password:'personal-test'});
  await supervisor('login',{name:'Ivania',password:'supervisor-test'});
  await admin('login',{name:'Admin',password:process.env.MARCACION_ADMIN});
  const now=new Date().toISOString();
  const card={host:'PC-PRUEBA-01',model:'PC de prueba',system:'Windows 11',lan:'192.168.2.105',issued:now};
  const entry={id:randomUUID(),device:'Laptop',kind:'Entrada',reason:'Prueba de ficha',captured:now};
  for(const bad of [{host:'<b>'},{lan:'8.8.8.8'},{lan:'192.168.1.999'},{issued:'2021-01-01T00:00:00Z'}]){
    await employee('marks',{...entry,equipment:{...card,...bad}},400);
  }
  await employee('marks',{...entry,equipment:{...card,serial:'ignorar'}},201);
  const other={...card,host:'PC-PRUEBA-02',lan:null};
  await employee('marks',{...entry,equipment:other},200);
  const exit={...entry,id:randomUUID(),kind:'Salida',equipment:other};
  await employee('marks',exit,201);
  const personal=(await employee('marks')).find(m=>m.id===entry.id);
  assert.ok(!('equipment' in personal) && !('equipmentData' in personal));
  for(const reader of [supervisor,admin]){
    const marks=await reader('marks');
    assert.deepEqual(marks.find(m=>m.id===entry.id).equipment,card);
    assert.deepEqual(marks.find(m=>m.id===exit.id).equipment,other);
    const event=(await reader('audit')).find(e=>e.mark===exit.id);
    assert.ok(event.alerts.includes('Cambio de nombre de equipo'));
    assert.deepEqual(event.equipment,other);
  }
  const {db}=await import('../models/connection.mjs');
  await db.run("UPDATE audit_log SET occurred='2000-01-01T00:00:00.000Z' WHERE mark=?",entry.id);
  assert.equal((await supervisor('marks')).find(m=>m.id===entry.id).equipment,null);
});

test('Recordatorios de entrada y salida con hora de Costa Rica y jornadas nocturnas',async()=>{
  const {reminderPlan}=await import('../models/reminders.mjs');
  const morning={day:'2026-12-23',start:'08:00',end:'17:00'};
  const night={...morning,start:'22:00',end:'06:00'};
  const time=value=>Date.parse('2026-12-'+value+':00-06:00');
  const plan=reminderPlan([morning],[],time('23T07:55'));
  assert.deepEqual(plan.events.map(e=>e.kind),['Entrada','Salida']);
  assert.equal(plan.events[0].begin,plan.now);
  assert.equal(plan.events[1].begin,time('23T16:55'));
  const marked=[{kind:'Entrada',captured:new Date(time('23T07:52')).toISOString()}];
  assert.deepEqual(reminderPlan([morning],marked,plan.now).events.map(e=>e.kind),['Salida']);
  marked.push({kind:'Salida',captured:new Date(time('23T16:52')).toISOString()});
  assert.equal(reminderPlan([morning],marked,time('23T16:55')).events.length,0);
  const late=reminderPlan([night],marked,time('24T05:55'));
  assert.equal(late.events.length,1);
  assert.equal(late.events[0].begin,late.now);
  assert.equal(late.events[0].time,time('24T06:00'));
  assert.equal(reminderPlan([],[],plan.now).events.length,0);
  const {readFileSync}=await import('node:fs');
  const {runInNewContext}=await import('node:vm');
  const calendar=runInNewContext(readFileSync(new URL('../views/reminders.js',import.meta.url),'utf8')+'\nreminderCalendar(plan)',{plan});
  assert.match(calendar,/DTSTART:20261223T140000Z/);
  assert.match(calendar,/DTSTART:20261223T230000Z/);
  assert.equal(calendar.match(/TRIGGER:-PT5M/g).length,2);
  assert.ok(calendar.endsWith('END:VCALENDAR\r\n'));
});

test('Solo el empleado puede consultar sus propios recordatorios',async()=>{
  const supervisor=client(),person=client();
  await person('reminders',undefined,401);
  await supervisor('login',{name:'Ivania',password:'supervisor-test'});
  await supervisor('reminders',undefined,403);
  const account={name:'Turno recordatorios',password:randomUUID()};
  await supervisor('team',account,201);
  await person('login',account);
  assert.deepEqual((await person('reminders')).events,[]);
  const day=new Date(Date.now()+18*3600000).toISOString().slice(0,10);
  await supervisor('schedules',{day,owner:account.name,start:'08:00',end:'17:00'});
  const result=await person('reminders');
  assert.deepEqual(result.events.map(e=>e.kind),['Entrada','Salida']);
  assert.ok(result.events.every(e=>!('owner' in e)));
  for(const path of ['/reminders.js','/notification-worker.js']) assert.equal((await fetch(base+path)).status,200);
});

test('La hora oficial se asigna en el servidor, incluso ante una excepción o un reintento',async()=>{
  const person=client(), supervisor=client();
  await person('login',{name:'Equipo',password:'personal-test'});
  await supervisor('login',{name:'Ivania',password:'supervisor-test'});
  for(const data of [
    {kind:'Entrada',photo:'data:image/jpeg;base64,YQ==',lat:9.93,lon:-84,accuracy:10},
    {kind:'Salida',reason:'Sin cámara',captured:'2001-01-01T00:00:00Z',reported:'2030-01-01T10:00',received:'2030-01-01T00:00:00Z'}
  ]) {
    const id=randomUUID(), before=Date.now();
    await person('marks',{id,...data},201);
    const after=Date.now();
    await person('marks',{id,...data,captured:'inválida'},200);
    const mark=(await person('marks')).find(m=>m.id===id);
    assert.equal(mark.captured,mark.received);
    assert.ok(Date.parse(mark.received)>=before && Date.parse(mark.received)<=after);
    assert.equal((await supervisor('audit')).find(e=>e.mark===id).occurred,mark.received);
  }
  const app=await (await fetch(base+'/app.js')).text();
  assert.doesNotMatch(app,/name="reported"|datetime-local|data\.reported/);
  assert.match(app,/id="officialClock"/);
});

test('Bandeja y evidencia privada de aclaraciones',async()=>{
  const boss=client(), employee=client(), other=client();
  await boss('login',{name:'Ivania',password:'supervisor-test'});
  await employee('login',{name:'Equipo',password:'personal-test'});
  await boss('team',{name:'OtroTurno',password:'prueba-12345'},201);
  await other('login',{name:'OtroTurno',password:'prueba-12345'});
  const id=randomUUID();
  await employee('marks',{id,kind:'Entrada',reason:'Sin señal'},201);
  await boss('review',{id,action:'Aclarar',reason:'Detalle'});
  const reply={id,action:'Responder',reason:'Mi respuesta'};
  await employee('review',{...reply,file:'data:image/png;base64,AAAA'},400);
  const file='data:application/pdf;base64,'+Buffer.from('%PDF-1.4 test').toString('base64');
  await employee('review',{...reply,file});
  const mark=(await boss('marks')).find(m=>m.id===id);
  const event=mark.events.at(-1);
  assert.equal(event.action,'Adjunto');
  assert.equal(event.reason,null);
  assert.equal((await employee('inbox')).version,event.id);
  assert.equal((await other('inbox')).version,null);
  await other('attachment/'+event.id,undefined,404);
  for(const account of [employee,boss]) assert.equal((await account('attachment/'+event.id)).file,file);
  await boss('review',{id,action:'Aprobar'});
});
