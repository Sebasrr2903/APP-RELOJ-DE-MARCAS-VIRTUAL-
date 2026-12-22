let scheduleOwner;
const shiftDays = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
const shiftDateFormat = new Intl.DateTimeFormat('es-CR',{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const formatShiftDate = value => shiftDateFormat.format(new Date(value+'T12:00:00Z'));
const shiftHours = item => esc(item.start)+' – '+esc(item.end)+(item.end<item.start?' (+1 día)':'');

function personalSchedule() {
  const today = day(Date.now());
  const next = schedules.filter(item=>item.day>=today).slice(0,3);
  return '<section class="panel shifts"><div class="panel-body"><h2>Mis próximas jornadas</h2>'+
    (next.map(item=>`<p>${formatShiftDate(item.day)} · <strong>${shiftHours(item)}</strong></p>`).join('')
      || '<p>Sin jornadas próximas.</p>')+'</div></section>';
}

function renderSchedule() {
  if (!team.includes(scheduleOwner)) scheduleOwner = team[0];
  const owner = scheduleOwner;
  const rows = schedules.filter(item=>item.owner===owner);
  const rule = recurring.find(item=>item.owner===owner);
  const today = day(Date.now());
  const row = (item,index)=>`<div class="shift-row">
    <div><strong>${formatShiftDate(item.day)}</strong> ${item.day===today?'<span class="pill blue">Hoy</span>':''}
      <p>${shiftHours(item)} · ${item.recurring?'Rotación':'Jornada individual'}</p></div>
    <div class="row"><button class="secondary" data-edit="${index}">${item.recurring?'Personalizar día':'Editar'}</button>
    ${item.recurring?'':`<button class="secondary remove" data-remove="${index}">Eliminar</button>`}</div></div>`;
  const past = rows.filter(item=>item.day<today);
  const upcoming = rows.slice(past.length);
  setHTML('scheduleView',pageHead('Horarios del equipo','Hora de Costa Rica · Las marcas reales se conservan.',
    '<button class="primary" id="newShift">+ Nueva jornada</button>')+`
    <section class="panel shifts"><div class="panel-body row">
      <label class="field">Persona<select id="shiftOwner">${team.map(name=>
        `<option ${name===owner?'selected':''}>${esc(name)}</option>`).join('')}</select></label>
      <button class="secondary" id="reloadShifts">Actualizar</button>
    </div></section>
    <section class="panel shifts"><div class="panel-body">
      <h2>Rotación semanal</h2>
      ${rule?`<p>${[...rule.weekdays].map(n=>shiftDays[n]).join(', ')||'Sin días entre semana'} · ${shiftHours(rule)}</p>
      <p>Fin de semana alterno desde ${formatShiftDate(rule.anchor)} · ${esc(rule.weekend_start)} – ${esc(rule.weekend_end)}</p>`:
      '<p>Sin rotación asignada.</p>'}
      <div class="row"><button class="secondary" id="ruleForm">${rule?'Editar':'Crear'} rotación</button>
      ${rule?'<button class="secondary remove" id="removeRule">Eliminar rotación</button>':''}</div>
    </div></section>
    <section class="panel shifts"><div class="panel-body">
      <h2>Jornadas de ${esc(owner)}</h2>
      <p>Se muestran las jornadas individuales y los próximos 14 días de rotación. Una jornada individual tiene prioridad sobre la rotación.</p>
      ${upcoming.map((item,i)=>row(item,i+past.length)).join('')||empty('Sin jornadas próximas.')}
      ${past.length?`<details><summary>Jornadas individuales anteriores (${past.length})</summary>${past.map(row).reverse().join('')}</details>`:''}
    </div></section>`);
  $('shiftOwner').onchange = event=>{ scheduleOwner=event.target.value; renderSchedule(); };
  $('reloadShifts').onclick = ()=>execute(refresh);
  $('newShift').onclick = ()=>editShift(owner);
  $('ruleForm').onclick = ()=>editShift(owner,rule,true);
  if (rule) $('removeRule').onclick = ()=>deleteShift(rule,true);
  $('scheduleView').querySelectorAll('[data-edit]').forEach(button=>{
    button.onclick=()=>editShift(owner,rows[button.dataset.edit]);
  });
  $('scheduleView').querySelectorAll('[data-remove]').forEach(button=>{
    button.onclick=()=>deleteShift(rows[button.dataset.remove],false);
  });
}

function deleteShift(item,isRule) {
  const question = isRule
    ? '¿Eliminar toda la rotación de '+item.owner+'? Se conservan las jornadas individuales.'
    : '¿Eliminar la jornada de '+item.owner+' del '+formatShiftDate(item.day)+'? Si hay una rotación para ese día, volverá a aplicarse.';
  if (!confirm(question)) return;
  execute(async()=>{
    await api(isRule?'recurring/delete':'schedules/delete',item);
    await refresh();
    notice(isRule?'Rotación eliminada.':'Jornada eliminada.');
  });
}

function editShift(owner,item,isRule=false) {
  const editing = item && !item.recurring;
  const dialog = document.createElement('dialog');
  dialog.className = 'shift-dialog';
  const time = (label,name,value,optional=false)=>`<label class="field">${label}
    <input type="time" name="${name}" value="${esc(value)}" ${optional?'':'required'}></label>`;
  const title = isRule ? (editing?'Editar rotación':'Crear rotación')
    : editing?'Editar jornada':item?'Personalizar día':'Nueva jornada';
  dialog.innerHTML = `<button class="close" aria-label="Cerrar">×</button>
    <h2 id="shiftTitle">${title}</h2><p>${esc(owner)}</p>
    <form>
      <label class="field">${isRule?'Primer sábado o domingo de trabajo':'Fecha'}
        <input type="date" name="${isRule?'anchor':'day'}" value="${isRule?esc(item?.anchor):esc(item?.day??day(Date.now()))}" required></label>
      <div class="row">${time('Entrada','start',item?.start??'08:00')}${time('Salida','end',item?.end??'17:00')}</div>
      ${isRule?`<fieldset><legend>Días entre semana</legend>
        <p>Dejá las horas en blanco para usar el horario general.</p>
        ${[1,2,3,4,5].map(n=>{
          const hours = item?.times.find(t=>t.weekday===n);
          return `<div class="weekday"><label><input type="checkbox" name="weekdays" value="${n}"
            ${!item||item.weekdays.includes(String(n))?'checked':''}>${shiftDays[n]}</label>
            ${time('Entrada','start'+n,hours?.start,true)}${time('Salida','end'+n,hours?.end,true)}</div>`;
        }).join('')}</fieldset>
        <p>El fin de semana alterna entre sábado y domingo.</p>
        <div class="row">${time('Entrada fin de semana','weekendStart',item?.weekend_start??'08:00')}
        ${time('Salida fin de semana','weekendEnd',item?.weekend_end??'12:00')}</div>`:''}
      <div role="alert"></div>
      <button type="submit" class="primary">Guardar ${isRule?'rotación':'jornada'}</button>
    </form>`;
  dialog.setAttribute('aria-labelledby','shiftTitle');
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  dialog.querySelector('.close').onclick=()=>dialog.close();
  const form=dialog.querySelector('form');
  form.onsubmit=async event=>{
    event.preventDefault();
    const fields=new FormData(form);
    const data={owner,...Object.fromEntries(fields)};
    if (isRule) {
      data.weekdays=fields.getAll('weekdays').map(Number);
      data.times=data.weekdays.map(weekday=>({weekday,start:data['start'+weekday]||null,end:data['end'+weekday]||null}))
        .filter(t=>t.start||t.end);
    } else if (editing) {
      Object.assign(data,{originalDay:item.day,originalStart:item.start,originalEnd:item.end});
    }
    const submit=form.querySelector('[type=submit]');
    submit.disabled=true;
    try {
      await api(isRule?'recurring':'schedules',data);
    } catch (error) {
      form.querySelector('[role=alert]').textContent=error.message;
      submit.disabled=false;
      return;
    }
    dialog.close();
    notice(isRule?'Rotación guardada.':'Jornada guardada.');
    await execute(refresh);
  };
  dialog.showModal();
}
