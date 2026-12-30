const waiting = m => m.status==='Requiere aclaración';
const answered = m => m.status==='Pendiente de revisión' && m.events.some(e=>e.action==='Responder');
const hasThread = m => m.events.some(e=>e.action==='Aclarar');
const needsAction = m => canSupervise(user) ? answered(m) : waiting(m);
const threadStatus = m => waiting(m)?'Pendiente de respuesta':answered(m)?'Respondida':m.status;
function threadHistory(m) {
  return m.events.map(e=>e.action==='Adjunto'
    ? `<button class="secondary" data-file="${esc(e.id)}">Descargar evidencia</button>`
    : `<div class="thread-note ${e.action==='Responder'?'reply':''}"><strong>${esc(e.actor)} · ${esc(({Aclarar:'Solicitud',Responder:'Respuesta',Aprobar:'Aprobación',Rechazar:'Rechazo'})[e.action]||e.action)}</strong> · ${esc(dateLabel(e.date))}<div>${esc(e.reason)}</div></div>`).join('');
}
document.addEventListener('click',event=>{
  const btn=event.target.closest('[data-file]');
  if (!btn) return;
  execute(async()=>{
    const {file}=await api('attachment/'+btn.dataset.file);
    const link=document.createElement('a');
    link.download='evidencia.'+(file.startsWith('data:application/pdf')?'pdf':file.startsWith('data:image/png')?'png':'jpg');
    link.href=file;
    link.click();
  });
});

function reviewDialog(m,action) {
  const reply=action==='Responder';
  const dialog=document.createElement('dialog');
  dialog.className='shift-dialog';
  dialog.innerHTML=`<form>
    <strong>${reply?'Responder solicitud':'Pedir aclaración'} · ${esc(m.owner)}</strong>
    <div>${esc(m.kind)} · ${esc(dateLabel(m.received))} · ${esc(m.site||'Sin lugar indicado')}</div>
    ${threadHistory(m)}
    ${reply?'':`<label class="field">Motivo<select name="category">${['Llegada tardía','Ubicación incorrecta','Fotografía no válida','Marcación fuera de horario','Fecha incorrecta','Otro motivo'].map(x=>'<option>'+x+'</option>').join('')}</select></label>`}
    <label class="field">${reply?'Tu explicación':'¿Qué debe aclarar el colaborador?'}<textarea name="message" rows="4" maxlength="450" required></textarea></label>
    ${reply?'<label class="field">Evidencia opcional · JPG, PNG o PDF hasta 1 MB<input type="file" accept="image/jpeg,image/png,application/pdf"></label>':''}
    <div role="alert"></div><div class="toolbar"><button class="primary">${reply?'Enviar aclaración':'Enviar solicitud'}</button><button type="button" class="secondary">Cancelar</button></div></form>`;
  document.body.append(dialog);
  const form=dialog.querySelector('form');
  dialog.onclose=()=>dialog.remove();
  form.querySelector('[type=button]').onclick=()=>dialog.close();
  form.onsubmit=async event=>{
    event.preventDefault();
    const submit=form.querySelector('.primary');
    submit.disabled=true;
    try {
      const message=form.elements.message.value.trim();
      if(!message) throw Error('Escribí un mensaje.');
      const reason=reply?message:form.elements.category.value+' · '+message;
      const input=form.querySelector('[type=file]')?.files[0];
      if(input?.size>1048576) throw Error('El archivo supera 1 MB.');
      const file=input && await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(Error('No se pudo leer el archivo.'));
        reader.readAsDataURL(input);
      });
      await api('review',{id:m.id,action,reason,file});
      dialog.close();
      notice(reply?'Respuesta enviada a supervisión.':'Solicitud enviada al colaborador.');
      await execute(refreshThreads);
    } catch(error){form.querySelector('[role=alert]').textContent=error.message;}
    finally {submit.disabled=false;}
  };
  dialog.showModal();
}
let inboxTimer, inboxOpen=false, inboxBusy=false;
function inboxKey(){return 'inbox-'+user.name;}
function inboxEnabled(){try{return localStorage.getItem(inboxKey())==='on' && Notification.permission==='granted';}catch{return false;}}
function drawInbox() {
  const pending=marks.filter(needsAction);
  const supervisor=canSupervise(user);
  $('clarCount').textContent=pending.length;
  const label=supervisor?'Respuestas por revisar':'Solicitudes por responder';
  const first=pending[0];
  const expanded=!supervisor && (inboxOpen || first);
  setHTML('inbox',`<div class="toolbar inbox-tools"><button id="openInbox" class="secondary">🔔 ${label} · ${pending.length}</button>
    ${window.isSecureContext && 'Notification' in window && 'serviceWorker' in navigator?`<button class="secondary" id="toggleInbox">${inboxEnabled()?'Desactivar':'Activar'} avisos de aclaraciones</button>`:''}</div>
    ${first && supervisor && view!=='clarifications'?`<div class="notice">Nueva respuesta de ${esc(first.owner)} · ${esc(first.kind)} · ${esc(dateLabel(first.received))}</div>`:''}
    ${expanded?`<section class="panel inbox-list"><div class="panel-head"><h2>Mis aclaraciones</h2></div>${marks.filter(inboxOpen?hasThread:waiting).sort((a,b)=>Number(waiting(b))-Number(waiting(a))).map(m=>`<article class="mark" data-mark="${esc(m.id)}"><strong>${esc(m.kind)} · ${esc(dateLabel(m.received))} · ${esc(m.site)}</strong> ${statusPill(threadStatus(m))}${threadHistory(m)}${waiting(m)?'<button class="primary" data-action="Responder">Responder solicitud</button>':''}</article>`).join('')||empty('Sin solicitudes.')}</section>`:''}`);
  $('openInbox').onclick=()=>{
    if(supervisor) setView('clarifications');
    else {inboxOpen=!inboxOpen;drawInbox();}
    $('inbox').scrollIntoView?.();
  };
  if($('toggleInbox')) $('toggleInbox').onclick=()=>execute(async()=>{
    if(inboxEnabled()) localStorage.removeItem(inboxKey());
    else {
      if(await Notification.requestPermission()!=='granted') return notice('Habilitá las notificaciones en los permisos del navegador.');
      await navigator.serviceWorker.register('/notification-worker.js');
      localStorage.setItem(inboxKey(),'on');
      notice('Recibirás avisos mientras el sitio esté abierto con tu sesión iniciada.');
    }
    drawInbox();
  });
  bindMarkActions();
  if(first && inboxEnabled()) sendInboxAlert(pending,label).catch(()=>{});
  if(!inboxTimer) inboxTimer=setInterval(checkInbox,30000);
}
async function sendInboxAlert(list,label){
  const key=inboxKey()+'-last';
  const version=Math.max(...list.map(m=>Number(m.events.at(-1).id)));
  const previous=JSON.parse(localStorage.getItem(key)||'{}');
  if(previous.version===version && Date.now()-previous.time<3600000) return;
  await navigator.serviceWorker.register('/notification-worker.js');
  const worker=await navigator.serviceWorker.ready;
  await worker.showNotification('America Service · Aclaraciones',{body:label+' · '+list.length,tag:inboxKey()});
  localStorage.setItem(key,JSON.stringify({version,time:Date.now()}));
}
async function refreshThreads(){
  marks=await api('marks');
  if(canSupervise(user)){
    if(view==='clarifications') renderClarifications();
    if(view==='dashboard') renderDashboard();
  }else bindFilters('personal');
  drawInbox();
}
async function checkInbox(){
  if(inboxBusy || !user) return;
  inboxBusy=true;
  try {
    const {version}=await api('inbox');
    const current=marks.reduce((v,m)=>Math.max(v,Number(m.events.at(-1)?.id||0)),0);
    if(Number(version)!==current) await refreshThreads();
    else if(inboxEnabled() && marks.some(needsAction)) await sendInboxAlert(marks.filter(needsAction),canSupervise(user)?'Respuestas por revisar':'Solicitudes por responder');
  } catch {} finally {inboxBusy=false;}
}
navigator.serviceWorker?.addEventListener('message',event=>{
  if(event.data==='open-inbox') $('openInbox')?.click();
});
