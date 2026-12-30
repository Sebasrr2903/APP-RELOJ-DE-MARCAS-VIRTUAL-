const $ = id => document.getElementById(id);
const zone = 'America/Costa_Rica';
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const initials = value => String(value || '').split(/\s+/).slice(0,2).map(part => part[0]).join('').toUpperCase();
const dateLabel = value => new Intl.DateTimeFormat('es-CR',{dateStyle:'medium',timeStyle:'short',timeZone:zone}).format(new Date(value));
const day = value => new Intl.DateTimeFormat('sv-SE',{timeZone:zone}).format(new Date(value));
const dayName = value => new Intl.DateTimeFormat('es-CR',{weekday:'short',timeZone:zone}).format(new Date(value)).replace('.','').toUpperCase();
const notice = message => { $('notice').innerHTML = message ? `<div class="notice"><span>⚠</span><div>${esc(message)}</div></div>` : ''; };
let user, stream, selfie, queued, marks = [], schedules = [], team = [], recurring = [], view = 'dashboard';

let clockTimer, serverTime;
const officialClock = new Intl.DateTimeFormat('es-CR',{timeZone:zone,dateStyle:'medium',timeStyle:'medium'});
function showClock() {
  clearInterval(clockTimer);
  const clock=$('officialClock');
  if (!clock || !serverTime) return;
  function tick() {
    clock.textContent=officialClock.format(serverTime.value+performance.now()-serverTime.start);
  }
  tick();
  clockTimer=setInterval(tick,1000);
}

async function api(path, data) {
  const response = await fetch('/api/'+path, data === undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const date=Date.parse(response.headers.get('Date'));
  if (Number.isFinite(date)) serverTime={value:date,start:performance.now()};
  const result = await response.json();
  if (response.status===401 && user && path!=='login') {
    stopCamera();
    location.reload();
    throw new Error('Sesión finalizada.');
  }
  if (!response.ok) throw new Error(result.message || 'No se pudo completar la solicitud.');
  return result;
}
async function execute(work) { try { await work(); } catch (error) {
  if (!$('loginScreen').hidden) $('loginNotice').textContent = error.message;
  else notice(error.message);
} }
function setHTML(id, html) { $(id).innerHTML = html; }
function empty(message='No hay registros para mostrar.') { return `<div class="empty">${esc(message)}</div>`; }
function statusPill(status) { const type = status==='Respondida'?'blue':status==='Pendiente de respuesta'|| status === 'Pendiente de revisión' || status === 'Requiere aclaración' ? 'pending' : status === 'Rechazada' ? 'red' : ''; return `<span class="pill ${type}">${esc(status)}</span>`; }

const canSupervise = account => ['supervision','admin'].includes(account?.role);

async function enter(account) {
  user = account;
  const supervisor = canSupervise(account);
  $('nav').hidden = !supervisor;
  $('area').textContent = account.role === 'admin' ? 'Administración' : supervisor ? 'Supervisión' : 'Personal';
  $('crumb').textContent = supervisor ? 'Resumen' : 'Mi jornada';
  $('loginScreen').hidden = true; $('app').hidden = false;
  $('profileName').textContent = account.name; $('profileAvatar').textContent = initials(account.name);
  $('profileRole').textContent = roleLabels[account.role];
  if (!supervisor) { $('supervisorViews').hidden = true; $('personalView').hidden = false; await refresh(); }
  else { $('supervisorViews').hidden = false; $('personalView').hidden = true; await refresh(); }
}
$('login').onsubmit = event => { event.preventDefault(); $('loginNotice').textContent = ''; execute(async () => { const account = await api('login',Object.fromEntries(new FormData(event.target))); event.target.reset(); await enter(account); }); };
$('logout').onclick = () => execute(async () => { stopCamera(); if(typeof stopReminders==='function') stopReminders(); await api('logout',{}); location.reload(); });
$('nav').onclick = event => { const button = event.target.closest('button[data-view]'); if (!button || !canSupervise(user)) return; setView(button.dataset.view); };
function setView(next) { view = next; document.querySelectorAll('#nav button').forEach(button => button.classList.toggle('active',button.dataset.view===next)); const labels={audit:'Auditoría y seguridad',dashboard:'Resumen',team:'Personal y jornadas',schedule:'Horarios',clarifications:'Aclaraciones'}; $('crumb').textContent=labels[next]; renderSupervisor(); }

async function refresh() {
  const supervision = canSupervise(user);
  const result = await Promise.all([api('marks'),api('schedules'),supervision ? api('team') : [],supervision ? api('recurring') : [],user.role==='admin' ? api('accounts') : []]);
  marks=result[0]; schedules=result[1]; team=result[2]; recurring=result[3]; accounts=result[4];
  if (supervision) renderSupervisor();
  else renderPersonal();
  drawInbox();
}
function renderSupervisor() {
  ['auditView','dashboardView','teamView','scheduleView','clarificationsView'].forEach(id => $(id).hidden = id !== view+'View');
  if (view === 'audit') {
    if (typeof renderAudit === 'function') execute(renderAudit);
    else setHTML('auditView',empty('Auditoría no disponible. Verificá que el servidor esté actualizado.'));
  }
  if (view === 'dashboard') renderDashboard();
  if (view === 'team') renderTeam();
  if (view === 'schedule') renderSchedule();
  if (view === 'clarifications') renderClarifications();
  $('clarCount').textContent = marks.filter(needsAction).length;
}
function pageHead(title,subtitle,action='') { return `<div class="page-head"><div><h1>${title}</h1><p>${subtitle}</p></div>${action}</div>`; }
function stats() {
  const pending=marks.filter(mark=>mark.status==='Pendiente de revisión').length, approved=marks.filter(mark=>mark.status==='Aprobada').length;
  return `<div class="grid stats"><div class="stat"><div class="stat-head">Personal del equipo <span class="stat-icon">♧</span></div><strong>${String(Math.max(team.length,1)).padStart(2,'0')}</strong><small>Personas activas</small></div><div class="stat"><div class="stat-head">Con marca hoy <span class="stat-icon">♙</span></div><strong>${String(new Set(marks.filter(mark=>day(mark.received)===day(new Date())).map(mark=>mark.owner)).size).padStart(2,'0')}</strong><small>Registros recibidos</small></div><div class="stat"><div class="stat-head">Pendientes de revisión <span class="stat-icon">◷</span></div><strong>${String(pending).padStart(2,'0')}</strong><small>Requieren tu atención</small></div><div class="stat"><div class="stat-head">Marcas aprobadas <span class="stat-icon">✓</span></div><strong>${String(approved).padStart(2,'0')}</strong><small>Entradas y salidas individuales</small></div></div>`;
}
function renderDashboard() {
  setHTML('dashboardView',pageHead('Resumen de asistencia','Personal de America Service asignado a Claro.','<button class="primary" data-view-action="team">＋ Agregar personal</button>')+stats()+`<div class="notice"><span>🛡</span><div><strong>Revisión manual</strong><p>La ubicación del navegador es una referencia. Revisá la evidencia de cada entrada y salida antes de aprobar, pedir aclaración o rechazar.</p></div></div><section class="panel"><div class="panel-head"><h2>Marcas del equipo <span class="pill blue" id="dashCount"></span></h2><button class="secondary" id="dashboardRefresh">↻ Actualizar</button></div><div class="panel-body"><div class="toolbar"><input id="dashSearch" placeholder="⌕ Buscar persona, lugar o equipo..."/><select id="dashStatus"><option value="">Todos los estados</option><option>Pendiente de revisión</option><option>Requiere aclaración</option><option>Aprobada</option><option>Rechazada</option></select></div>${dateFilters("dash")}</div><div id="dashMarks"></div></section>`);
  $('dashboardRefresh').onclick=()=>execute(refresh); bindFilters('dash'); document.querySelector('[data-view-action]')?.addEventListener('click',()=>{setView('team');showUserForm();});
}
const markFilters = {dash:{}, personal:{}};
function dateFilters(prefix) {
  return '<div class="toolbar mark-dates">'+
    '<label class="field">Fecha<input type="date" id="'+prefix+'Date"></label>'+
    '<label class="field">Hasta (opcional)<input type="date" id="'+prefix+'End"></label>'+
    '<button type="button" class="secondary" id="'+prefix+'Clear">Limpiar filtros</button></div>';
}
function bindFilters(prefix) {
  const state = markFilters[prefix];
  const fields = prefix === 'dash' ? ['Date','End','Search','Status'] : ['Date','End'];
  function update() {
    for (const key of fields) state[key] = $(prefix+key).value;
    const {Date:from, End:to, Search:query='', Status:status} = state;
    const search = query.trim().toLocaleLowerCase();
    const invalid = from && to && from > to;
    const list = invalid ? [] : marks.filter(mark=>{
      if (status && mark.status !== status) return false;
      if (search && ![mark.owner,mark.site,mark.equipment?.host].join(' ').toLocaleLowerCase().includes(search)) return false;
      if (!from && !to) return true;
      const date = day(mark.received);
      return (!from || date >= from) && date <= (to || from);
    });
    $(prefix+'Count').textContent = list.length + (list.length===1?' registro':' registros');
    setHTML(prefix+'Marks',invalid ? empty('La fecha final debe ser igual o posterior a la inicial.') : renderMarkList(list));
    bindMarkActions();
  }
  for (const key of fields) {
    const field = $(prefix+key);
    field.value = state[key] || '';
    if (key==='Search') field.oninput=update;
    else field.onchange=update;
  }
  $(prefix+'Clear').onclick=()=>{
    for (const key of fields) $(prefix+key).value='';
    update();
  };
  update();
}
const roleLabels = {personal:'Empleado',supervision:'Supervisor',admin:'Administrador'};
let accounts = [];

function renderTeam() {
  const admin = user.role==='admin';
  const people = admin ? accounts : team.map(name=>({name,role:'personal'}));
  const today = day(Date.now());
  const rows = people.map(({name,role})=>{
    const employee = role==='personal';
    const removable = employee && !['equipo','ivania','admin'].includes(name.toLowerCase());
    const next = employee && schedules.find(s=>s.owner===name && s.day>=today);
    const hours = next ? shiftHours(next)+'<small> '+formatShiftDate(next.day)+'</small>'
      : employee ? 'Sin jornada próxima' : '—';
    return `<tr>
      <td><div class="person"><span class="avatar">${esc(initials(name))}</span>${esc(name)}</div></td>
      <td><span class="pill ${employee?'':'blue'}">${roleLabels[role]}</span></td>
      <td>${hours}</td>
      <td>${employee?`<button class="secondary" data-schedule-owner="${esc(name)}">Editar horario</button>`:''}
        ${removable?`<button type="button" class="secondary remove-employee" data-remove-employee="${esc(name)}">Eliminar empleado</button>`:''}</td>
    </tr>`;
  }).join('');
  const add = '<button class="primary" id="addPerson">＋ '+(admin?'Crear usuario':'Agregar empleado')+'</button>';
  setHTML('teamView',pageHead('Personal y jornadas',admin?'Cuentas, roles y horarios del equipo.':'Empleados y próximas jornadas.',add)+`
    <section class="panel">
      <div class="panel-head row"><h2>Mi equipo <span class="pill blue">${people.length}</span></h2>
        <input id="teamSearch" aria-label="Buscar por nombre o rol" placeholder="Buscar por nombre o rol">
      </div>
      <div style="overflow:auto"><table class="table">
        <thead><tr><th>Usuario</th><th>Rol</th><th>Próxima jornada</th><th>Acciones</th></tr></thead>
        <tbody id="teamRows">${rows}</tbody></table></div>
    </section>`);
  $('addPerson').onclick=showUserForm;
  document.querySelectorAll('[data-remove-employee]').forEach(button=>{
    button.onclick=()=>{
      const name=button.dataset.removeEmployee;
      if (!confirm('¿Eliminar la cuenta de '+name+'? Perderá el acceso y saldrá del equipo. Se conservarán sus marcas, horarios y auditoría. El nombre quedará reservado.')) return;
      execute(async()=>{
        button.disabled=true;
        try {
          await api('team/delete',{name});
          await refresh();
          notice('Cuenta eliminada: '+name);
        } finally { button.disabled=false; }
      });
    };
  });
  $('teamSearch').oninput=()=>{
    const query=$('teamSearch').value.toLocaleLowerCase();
    document.querySelectorAll('#teamRows tr').forEach(row=>row.hidden=!row.textContent.toLocaleLowerCase().includes(query));
  };
  document.querySelectorAll('[data-schedule-owner]').forEach(button=>button.onclick=()=>{
    scheduleOwner=button.dataset.scheduleOwner;
    setView('schedule');
  });
}


function renderClarifications(){
  const list=marks.filter(hasThread).sort((a,b)=>Number(answered(b))-Number(answered(a))||Number(waiting(b))-Number(waiting(a)));
  setHTML('clarificationsView',pageHead('Aclaraciones','Las respuestas pendientes de revisión aparecen primero.')+
    '<section class="panel"><div class="panel-head"><h2>Solicitudes</h2><select id="threadFilter" aria-label="Estado de solicitud"><option>Abiertas</option><option>Respondida</option><option>Pendiente de respuesta</option><option>Aprobada</option><option>Rechazada</option><option>Todas</option></select></div><div id="threads"></div></section>');
  const filter=$('threadFilter');
  filter.onchange=()=>{
    const filtered=list.filter(m=>filter.value==='Todas'||(filter.value==='Abiertas'?waiting(m)||answered(m):threadStatus(m)===filter.value));
    setHTML('threads',filtered.length?renderMarkList(filtered):empty('Sin solicitudes en este estado.'));
    bindMarkActions();
  };
  filter.onchange();
}
function renderMarkList(list){return list.length?list.map(renderMark).join(''):empty('No hay marcas para mostrar.');}
function equipmentDetails(card) {
  if (!card || !canSupervise(user)) return '';
  return `<div class="equipment-data"><strong>Equipo Windows · ${esc(card.host)}</strong>
    <div>${esc(card.model)} · ${esc(card.system)}</div>
    <div>IPv4 privada: ${esc(card.lan||'No incluida')}</div>
    <small>Datos aportados por el empleado · Sin verificación del equipo físico</small></div>`;
}

function equipmentPanel() {
  return `<details class="equipment-panel"><summary>Adjuntar equipo Windows (opcional)</summary>
    <p>Abrí Equipo America Service y arrastrá la ficha aquí o usá «Copiar ficha» y pegala con Ctrl+V.</p>
    <input id="pcDrop" aria-label="Pegar o soltar ficha de Windows" placeholder="Soltá o pegá la ficha aquí" autocomplete="off">
    <p id="pcPreview" role="status"></p>
    <button type="button" id="pcClear" class="secondary" hidden>Quitar ficha</button>
    <p>Al enviar, supervisión y administración podrán consultar estos datos durante 90 días. La ficha vence en 10 minutos.</p>
  </details>`;
}

function bindEquipment() {
  let card=null;
  const field=$('pcDrop'), preview=$('pcPreview'), clear=$('pcClear');
  function reset(message='') {
    card=null;
    if (queued) delete queued.equipment;
    field.value='';
    preview.textContent=message;
    clear.hidden=true;
  }
  function attach(text) {
    if ($('send').disabled) return;
    reset();
    try {
      if (!text.startsWith('AS-PC/1 ') || text.length>1024) throw new Error();
      const {host,model,system,lan,issued}=JSON.parse(text.slice(8));
      if (![host,model,system,issued].every(v=>typeof v==='string' && v.trim())
          || (lan!==null && typeof lan!=='string')) throw new Error();
      const age=Date.now()-Date.parse(issued);
      if (!Number.isFinite(age) || age>600000 || age< -120000) {
        reset('Revisá el reloj de Windows y generá una ficha nueva.');
        return;
      }
      card={host,model,system,lan,issued};
      if (queued) queued.equipment=card;
      preview.textContent='Equipo adjunto · '+host+' · '+model+' · '+system+' · IPv4 privada: '+(lan||'No incluida');
      clear.hidden=false;
    } catch { reset('La ficha no es válida. Arrastrala de nuevo desde el agente.'); }
  }
  field.onpaste=event=>{event.preventDefault();attach(event.clipboardData.getData('text/plain'));};
  field.ondragover=event=>{event.preventDefault();event.dataTransfer.dropEffect='copy';};
  field.ondrop=event=>{event.preventDefault();attach(event.dataTransfer.getData('text/plain'));};
  field.onbeforeinput=event=>event.preventDefault();
  clear.onclick=()=>{if (!$('send').disabled) reset();};
  if (queued?.equipment) {
    field.closest('details').open=true;
    attach('AS-PC/1 '+JSON.stringify(queued.equipment));
  }
  return ()=>card;
}

function markNetwork(mark) {
  if (!canSupervise(user)) return '';
  const address = mark.markIp
    ? esc(mark.markIp) + (mark.ipSource ? ' · ' + esc(mark.ipSource) : '')
    : esc(mark.ipSource || 'Sin registro de IP disponible');
  return '<p style="overflow-wrap:anywhere"><strong>IP de la marcación:</strong> ' + address + '</p>';
}

function renderMark(mark){const gps=Number.isFinite(mark.lat)&&Number.isFinite(mark.lon);return `<article class="mark" data-mark="${esc(mark.id)}"><div class="mark-top"><div><h3>${esc(mark.owner)} · ${esc(mark.kind)}</h3><p>Hora oficial · ${esc(officialClock.format(new Date(mark.received)))} · Costa Rica · ${esc(mark.device)}</p></div>${statusPill(threadStatus(mark))}</div>${dateLabel(mark.captured)!==dateLabel(mark.received)?'<p>Hora informada anteriormente: '+esc(dateLabel(mark.captured))+'</p>':''}${markNetwork(mark)}${equipmentDetails(mark.equipment)}${mark.site?`<p><strong>Lugar:</strong> ${esc(mark.site)}</p>`:''}${mark.reason?`<p><strong>Motivo de incidencia:</strong> ${esc(mark.reason)}</p>`:''}${mark.observation?`<p><strong>Observación:</strong> ${esc(mark.observation)}</p>`:""}<p>${gps?`Coordenadas: ${esc(mark.lat)}, ${esc(mark.lon)} · Precisión aproximada: ${Math.round(mark.accuracy)} m <button class="secondary copy-coords" data-coords="${esc(mark.lat+', '+mark.lon)}">Copiar coordenadas</button>`:'Ubicación no disponible'}</p>${gps&&Math.abs(mark.lat)<=85.0511&&Math.abs(mark.lon)<=180?`<mark-map data-lat="${mark.lat}" data-lon="${mark.lon}" role="group" aria-label="Mapa de la ubicación reportada"></mark-map>`:""}<p class="pill pending">Sin GPS verificable</p>${mark.photo?`<img src="${mark.photo}" alt="Selfie de la marca" style="max-width:180px;display:block;margin-top:12px;border-radius:9px">`:''}${threadHistory(mark)}${canSupervise(user)&&mark.status==='Pendiente de revisión'?`<div class="mark-actions"><button data-action="Aprobar">Aprobar marca</button><button class="secondary" data-action="Aclarar">Pedir aclaración</button><button class="secondary" data-action="Rechazar">Rechazar</button></div>`:user.role==='personal'&&mark.status==='Requiere aclaración'?`<div class="mark-actions"><button data-action="Responder">Responder aclaración</button></div>`:''}</article>`;}
function bindMarkActions() {
  document.querySelectorAll('.copy-coords').forEach(button=>{
    button.onclick=()=>navigator.clipboard?.writeText(button.dataset.coords).then(()=>notice('Coordenadas copiadas.'));
  });
  document.querySelectorAll('[data-action]').forEach(button=>{
    button.onclick=()=>{
      const id=button.closest('[data-mark]').dataset.mark;
      const mark=marks.find(item=>item.id===id);
      if (!mark) return;
      const action=button.dataset.action;
      if(action==='Aclarar'||action==='Responder') return reviewDialog(mark,action);
      let reason='';
      if (action==='Aprobar') {
        const details=mark.kind+' de '+mark.owner+' ('+dateLabel(mark.received)+')';
        if (!confirm('¿Aprobar la marca sin GPS verificable?\n'+details+'\nLa decisión quedará registrada a tu nombre.')) return;
      } else {
        reason=prompt('Indicá el motivo del rechazo');
        if (!reason?.trim()) return;
      }
      execute(async()=>{
        button.disabled=true;
        try {
          await api('review',{id,action,reason});
          notice(action==='Aprobar'?'Marca aprobada manualmente.':'Decisión guardada.');
          await refresh();
        } finally { button.disabled=false; }
      });
    };
  });
}

function renderPersonal(){setHTML('personalView',pageHead('Mi jornada','Marcá tu entrada y salida desde celular o laptop.')+'<div id="shiftReminders"></div>'+personalSchedule()+`<section class="panel capture"><div class="panel-head"><h2>Nueva marca</h2><span class="demo">Demostración</span></div><div class="panel-body"><form id="capture"><div class="official-time">Hora de Costa Rica <strong id="officialClock"></strong><small>La fecha y la hora se registran automáticamente cuando el servidor recibe tu marca.</small></div><div class="row"><label class="field">Movimiento<select name="kind"><option>Entrada</option><option>Salida</option></select></label><label class="field">Lugar o cliente<input name="site" maxlength="120" placeholder="Opcional"></label></div>${equipmentPanel()}<p><button type="button" class="secondary" id="camera">▣ Abrir cámara frontal</button> <button type="button" class="secondary" id="photo" hidden>Tomar selfie</button></p><video id="preview" autoplay playsinline muted hidden></video><img id="selfie" alt="Selfie capturada" hidden><p class="muted">La ubicación se captura automáticamente al enviar. La ubicación del navegador es una referencia. Supervisión revisará tu marca.</p><label id="lateOption"><input type="checkbox" name="late"> Reportar llegada tardía</label><p><label class="field">Observación (opcional)<textarea name="observation" rows="2" maxlength="350" placeholder="Agregá un comentario para supervisión"></textarea></label></p><p><button class="primary" id="send">Enviar marca</button></p></form></div></section><section class="panel" style="margin-top:20px"><div class="panel-head"><h2>Mis marcas <span class="pill blue" id="personalCount"></span></h2><button class="secondary" id="personalRefresh">↻ Actualizar</button></div><div class="panel-body">${dateFilters("personal")}</div><div id="personalMarks"></div></section>`);showClock();bindCapture();bindFilters('personal');if(typeof startReminders==='function') startReminders(user.name);$('personalRefresh').onclick=()=>execute(refresh);}
function stopCamera(){stream?.getTracks().forEach(track=>track.stop());stream=undefined;const preview=$('preview');if(preview){preview.srcObject=null;preview.hidden=true}$('photo')?.setAttribute('hidden','');}
function bindCapture(){const capture=$('capture');const equipment=bindEquipment();
  const {kind,late}=capture.elements;
  kind.onchange=()=>{
    late.disabled=$('lateOption').hidden=kind.value!=='Entrada';
    if(late.disabled) late.checked=false;
  };
  let cameraFailed=false;
  $('camera').onclick=()=>execute(async()=>{try{if(!navigator.mediaDevices)throw new Error('La cámara requiere localhost o HTTPS.');stopCamera();stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user'},audio:false});cameraFailed=false;}catch{cameraFailed=true;throw new Error('No se pudo abrir la cámara. Podés enviar la marca sin selfie para revisión.');}$('preview').srcObject=stream;$('preview').hidden=false;$('photo').hidden=false;});$('photo').onclick=()=>{const video=$('preview');if(!video.videoWidth)return notice('Esperá a que aparezca la imagen de la cámara.');const canvas=document.createElement('canvas');canvas.width=Math.min(640,video.videoWidth);canvas.height=Math.round(video.videoHeight*canvas.width/video.videoWidth);canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);selfie=canvas.toDataURL('image/jpeg',.82);$('selfie').src=selfie;$('selfie').hidden=false;stopCamera();notice('Selfie capturada.');};capture.onsubmit=event=>{event.preventDefault();execute(async()=>{const send=$('send');send.disabled=true;$('personalRefresh').disabled=true;try{if(!queued){const data=Object.fromEntries(new FormData(capture));if(!selfie&&!cameraFailed)throw new Error('Tomá una selfie antes de enviar la marca.');let coordinates={};try{coordinates=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(({coords})=>resolve({lat:coords.latitude,lon:coords.longitude,accuracy:coords.accuracy}),reject,{enableHighAccuracy:true,timeout:12000,maximumAge:0}));}catch{}queued={id:crypto.randomUUID(),equipment:equipment(),kind:data.kind,site:data.site,observation:data.observation.trim(),reason:[
  data.kind==='Entrada' && data.late && 'Llegada tardía reportada por el colaborador.',
  !selfie && 'Cámara no disponible.',
  !Number.isFinite(coordinates.lat) && 'El navegador no pudo obtener la ubicación.'
].filter(Boolean).join(' '),photo:selfie,device:/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)?'Celular':'Laptop',...coordinates};}if(queued.equipment && Date.now()-Date.parse(queued.equipment.issued)>600000) throw new Error('Ficha vencida. Volvé a arrastrarla o quitá la ficha.');const sentId=queued.id;await api('marks',queued);queued=selfie=undefined;capture.reset();kind.onchange();cameraFailed=false;stopCamera();notice('Marca recibida y pendiente de revisión.');await refresh();const saved=marks.find(m=>m.id===sentId);if(saved)notice(saved.kind+' registrada · '+officialClock.format(new Date(saved.received))+' · Costa Rica. Pendiente de revisión.');}finally{send.disabled=false;$('personalRefresh').disabled=false;}});};}

function showUserForm() {
  const admin=user.role==='admin';
  const dialog=document.createElement('dialog');
  dialog.className='shift-dialog';
  dialog.setAttribute('aria-labelledby','newUserTitle');
  dialog.innerHTML=`<button class="close" aria-label="Cerrar">×</button>
    <h2 id="newUserTitle">${admin?'Crear usuario':'Agregar empleado'}</h2>
    <form id="newUser">
      <label class="field">Nombre de usuario<input name="name" required minlength="2" maxlength="80" autocomplete="off"></label>
      ${admin?`<label class="field">Rol<select name="role">
        <option value="personal">Empleado</option><option value="supervision">Supervisor</option>
      </select></label>`:''}
      <p id="roleHelp"></p>
      <label class="field">Contraseña inicial<input name="password" type="password" autocomplete="new-password" required minlength="10" maxlength="128" placeholder="Mínimo 10 caracteres"></label>
      <div role="alert"></div>
      <button class="primary" type="submit">Crear usuario</button>
    </form>`;
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  dialog.querySelector('.close').onclick=()=>dialog.close();
  const form=dialog.querySelector('form');
  const help=()=>{
    $('roleHelp').textContent=form.elements.role?.value==='supervision'
      ? 'Podrá consultar marcas, fotos, ubicaciones, IP y auditoría de todo el equipo, tomar decisiones sobre marcas, asignar horarios y crear empleados.'
      : 'Podrá registrar entradas y salidas, ver sus horarios y marcas y responder solicitudes de aclaración.';
  };
  if (admin) form.elements.role.onchange=help;
  help();
  form.onsubmit=async event=>{
    event.preventDefault();
    const data=Object.fromEntries(new FormData(form));
    const submit=form.querySelector('[type=submit]');
    submit.disabled=true;
    let created;
    try {
      created=await api(admin?'accounts':'team',data);
    } catch(error) {
      form.querySelector('[role=alert]').textContent=error.message;
      submit.disabled=false;
      return;
    }
    dialog.close();
    notice('Cuenta creada para '+created.name+' · '+roleLabels[created.role]);
    await execute(refresh);
  };
  dialog.showModal();
}

api('me').then(enter).catch(()=>{});
