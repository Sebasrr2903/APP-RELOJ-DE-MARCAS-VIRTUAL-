import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';

Object.assign(process.env, {
  DATABASE_URL:'', RENDER:'', MARCACION_DB:':memory:', MARCACION_HOST:'127.0.0.1',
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
  await admin('review',{id,action:'Aprobar'},409);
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
