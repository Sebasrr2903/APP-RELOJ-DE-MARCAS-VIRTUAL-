let stopReminders=()=>{};
const reminderClock = new Intl.DateTimeFormat('es-CR',{
  timeZone:'America/Costa_Rica',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'
});

function reminderCalendar(plan) {
  const stamp=t=>new Date(t).toISOString().replace(/[-:]/g,'').replace('.000Z','Z').replace(/\.\d{3}Z$/,'Z');
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//America Service//Marcacion//ES','CALSCALE:GREGORIAN'];
  for (const e of plan.events.filter(e=>e.time>plan.now)) {
    const title='Recordá marcar tu '+e.kind.toLowerCase();
    lines.push('BEGIN:VEVENT','UID:'+e.kind+'-'+e.time+'@marcacion.america-service',
      'DTSTAMP:'+stamp(plan.now),'DTSTART:'+stamp(e.time),'DTEND:'+stamp(e.time+60000),
      'SUMMARY:'+title,'TRANSP:TRANSPARENT','BEGIN:VALARM','ACTION:DISPLAY',
      'TRIGGER:-PT5M','DESCRIPTION:'+title,'END:VALARM','END:VEVENT');
  }
  return lines.concat('END:VCALENDAR','').join('\r\n');
}

function startReminders(name) {
  stopReminders();
  const root=document.getElementById('shiftReminders');
  if (!root) return;
  root.innerHTML=`<section class="panel shifts"><div class="panel-body">
    <h2>Recordatorios de marcación</h2>
    <p role="status" class="reminder-message">Consultando tu horario…</p>
    <div class="row"><button class="secondary toggle-alerts" type="button">Activar notificaciones</button>
    <button class="secondary export-shifts" type="button" disabled>Descargar calendario (.ics)</button></div>
    <p class="reminder-help"></p>
    <small>Con la página cerrada, importá el archivo en tu calendario. Incluye los próximos 14 días con alarmas 5 minutos antes. Es una copia fija y no se actualiza con cambios de horario o marcas.</small>
  </div></section>`;
  const status=root.querySelector('.reminder-message');
  const toggle=root.querySelector('.toggle-alerts');
  const help=root.querySelector('.reminder-help');
  const download=root.querySelector('.export-shifts');
  const key='as:reminders:'+name;
  const capable=window.isSecureContext && 'Notification' in window && 'serviceWorker' in navigator;
  let stopped=false, timer, request=0, current, enabled=false;
  try { enabled=capable && Notification.permission==='granted' && localStorage.getItem(key)==='on'; } catch {}
  function explain() {
    toggle.hidden=!capable;
    toggle.textContent=enabled?'Desactivar notificaciones':'Activar notificaciones';
    help.textContent=capable
      ? 'Avisos 5 minutos antes de la entrada y la salida, con la página abierta y sesión activa. Hora de Costa Rica.'
      : 'Este navegador solo permite el aviso dentro de la página. Podés usar el calendario.';
    if (capable && Notification.permission==='denied') help.textContent='Notificaciones bloqueadas. Podés habilitarlas en los permisos del sitio o usar el calendario.';
  }
  async function sendAlert(event,message) {
    const tag='shift-'+event.time+'-'+event.kind;
    try {
      if (localStorage.getItem(key+':'+event.kind)===tag) return;
      await navigator.serviceWorker.register('/notification-worker.js');
      const worker=await navigator.serviceWorker.ready;
      if (stopped || !enabled || localStorage.getItem(key)!=='on') return;
      await worker.showNotification('America Service · Mi jornada',{body:message,tag});
      localStorage.setItem(key+':'+event.kind,tag);
    } catch { help.textContent='No se pudo enviar la notificación. El aviso sigue disponible aquí.'; }
  }
  async function check() {
    const id=++request;
    clearTimeout(timer);
    try {
      const response=await fetch('/api/reminders',{cache:'no-store'});
      if (stopped || id!==request) return;
      if (response.status===401 || response.status===403) {
        status.textContent='Volvé a iniciar sesión para consultar tus recordatorios.';
        download.disabled=true;
        return;
      }
      if (!response.ok) throw new Error();
      const plan=await response.json();
      if (stopped || id!==request) return;
      current=plan;
      download.disabled=!plan.events.some(e=>e.time>plan.now);
      const due=plan.events.filter(e=>e.begin<=plan.now);
      status.classList.toggle('notice',due.length>0);
      const upcoming=plan.events[0];
      status.textContent=upcoming ? 'Próxima marca: '+upcoming.kind.toLowerCase()+' · '+reminderClock.format(upcoming.time)
        : 'No hay marcas pendientes para los próximos 14 días.';
      if (due.length) {
        const messages=due.map(e=>'No olvidés marcar tu '+e.kind.toLowerCase()+' · '+reminderClock.format(e.time));
        status.textContent=messages.join(' · ');
        if (enabled) due.forEach((e,i)=>sendAlert(e,messages[i]));
      }
      const next=plan.events.find(e=>e.begin>plan.now);
      const delay=Math.min(due.length?60000:15*60000,next?next.begin-plan.now:Infinity);
      timer=setTimeout(check,Math.max(1000,delay));
    } catch {
      if (!stopped && id===request) {
        status.textContent='No se pudo consultar el horario. Se reintentará en un minuto.';
        download.disabled=true;
        timer=setTimeout(check,60000);
      }
    }
  }
  toggle.onclick=async()=>{
    try {
      if (enabled) enabled=false;
      else enabled=(await Notification.requestPermission())==='granted';
      localStorage.setItem(key,enabled?'on':'off');
      explain();
      if (enabled) check();
    } catch { enabled=false; explain(); help.textContent='El navegador no permitió activar los avisos.'; }
  };
  download.onclick=()=>{
    if (!current) return;
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([reminderCalendar(current)],{type:'text/calendar;charset=utf-8'}));
    link.download='Marcaciones.ics';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  };
  const visible=()=>{ if (!document.hidden) check(); };
  const openForm=e=>{if(e.data==='open-mark-form') document.getElementById('capture')?.scrollIntoView();};
  document.addEventListener('visibilitychange',visible);
  if (capable) navigator.serviceWorker.addEventListener('message',openForm);
  stopReminders=()=>{
    stopped=true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange',visible);
    if (capable) navigator.serviceWorker.removeEventListener('message',openForm);
  };
  explain();
  check();
}
