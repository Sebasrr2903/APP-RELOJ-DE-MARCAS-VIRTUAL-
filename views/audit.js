async function renderAudit() {
  setHTML('auditView',pageHead('Auditoría y seguridad','Últimos 90 días · Hora de Costa Rica',
    '<button class="primary" id="reloadAudit">Actualizar</button>')+`
    <section class="panel audit">
      <p>Una IP puede cambiar o ser compartida. Estas alertas no invalidan marcas ni verifican el GPS.</p>
      <div class="audit-tools">
        <input id="auditSearch" aria-label="Buscar actividad" placeholder="Usuario, IP o acción">
        <input type="date" aria-label="Fecha" id="auditDate">
        <label><input type="checkbox" id="auditAlerts"> Solo alertas</label>
      </div>
      <p id="auditTotal" role="status">Consultando actividad…</p>
      <div class="audit-scroll" tabindex="0">
        <table><thead><tr><th>Fecha y hora</th><th>Usuario</th><th>Acción</th><th>IP y origen</th>
        <th>Dispositivo</th><th>Ubicación de la marca</th><th>Revisión</th></tr></thead>
        <tbody id="auditRows"></tbody></table>
      </div>
      <div class="audit-tools"><button id="auditPrev" class="secondary">Anterior</button>
        <button id="auditNext" class="secondary">Siguiente</button></div>
    </section>`);
  const table = $('auditRows');
  $('reloadAudit').onclick = () => execute(renderAudit);
  let rows;
  try { rows = await api('audit'); }
  catch (error) {
    if (table.isConnected) $('auditTotal').textContent = error.message;
    return;
  }
  if (!table.isConnected) return;
  let page = 0;
  const size = 30;
  function draw() {
    const query = $('auditSearch').value.trim().toLowerCase();
    const date = $('auditDate').value;
    const filtered = rows.filter(r=>(!date || day(r.occurred)===date)
      && (!$('auditAlerts').checked || r.alerts.length)
      && [r.actor,r.target,r.action,r.ip].join(' ').toLowerCase().includes(query));
    const start = page*size;
    $('auditTotal').textContent = filtered.length
      ? `${start+1}–${Math.min(start+size,filtered.length)} de ${filtered.length} eventos`
      : 'No hay actividad para estos filtros.';
    $('auditPrev').disabled = page===0;
    $('auditNext').disabled = start+size>=filtered.length;
    table.innerHTML = filtered.slice(start,start+size).map(r=>{
      const location = r.lat==null || r.lon==null ? '—'
        : `${r.lat.toFixed(5)}, ${r.lon.toFixed(5)} (±${Math.round(r.accuracy)} m)`;
      const status = r.alerts.length ? r.alerts.join(' · ') : r.usual ? 'IP habitual' : '—';
      return `<tr><td>${esc(dateLabel(r.occurred))}</td><td>${esc(r.actor || 'Sin identificar')}
        ${r.action==='Acceso fallido' ? '<small>Sin autenticar</small>' : ''}</td>
        <td>${esc(r.action)}<small>${esc(r.target)}</small></td>
        <td>${esc(r.ip || '—')}<small>${esc(r.source)}</small></td>
        <td>${esc(r.device)}<small>${esc(r.browser)}</small></td>
        <td>${esc(location)}</td><td class="${r.alerts.length?'flag':r.usual?'usual':''}">${esc(status)}</td></tr>`;
    }).join('');
  }
  for (const id of ['auditSearch','auditDate','auditAlerts']) $(id).oninput = ()=>{ page=0; draw(); };
  $('auditPrev').onclick = ()=>{ page--; draw(); };
  $('auditNext').onclick = ()=>{ page++; draw(); };
  draw();
}
