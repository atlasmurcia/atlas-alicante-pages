(() => {
  const root = document.getElementById('campaign-roas');
  if (!root) return;
  root.innerHTML = `
    <div class="roas-head"><div><h2>Retorno de campañas · Meta</h2><p class="roas-note">Inversión del periodo y resultados de los leads captados en esas fechas, con sus cobros posteriores hasta hoy.</p></div><button class="btn" id="roas-export" disabled>Descargar retorno (CSV)</button></div>
    <div id="roas-state" class="state" role="status" aria-live="polite">Cargando campañas…</div>
    <div id="roas-kpis" class="kpis"></div>
    <div id="roas-notice" class="roas-notice" hidden></div>
    <div class="tablewrap"><table id="roas-table" aria-label="Retorno de campañas de Meta"></table></div>
    <p id="roas-pending" class="roas-note"></p>
    <details class="roas-method"><summary>Cómo se calcula el retorno</summary><ul>
      <li>Solo campañas con identificador verificado en el lead o en una atribución única de WhatsApp. Si los identificadores se contradicen o WhatsApp registra varias campañas para el mismo lead, el resultado queda pendiente.</li>
      <li>Leads sin duplicados marcados, vinculados a una ficha o mediante coincidencia única por teléfono o nombre. Una persona con varias campañas posibles queda pendiente.</li>
      <li>Cuando haya varias campañas para una misma persona, una cita realizada, presupuesto aceptado o pago posterior ligado de forma directa a uno de sus leads puede resolver la campaña. Si esos vínculos apuntan a campañas distintas, queda pendiente.</li>
      <li>Los resultados se asignan al primer lead del paciente en su única campaña. Las valoraciones y primeras consultas son citas realizadas. Un cierre es un presupuesto aceptado o un tratamiento reconocido realizado después de valoración o primera consulta.</li>
      <li>Importe aceptado: suma de presupuestos aceptados después del primer lead. Facturación neta: facturas emitidas vinculadas a pagos posteriores al lead; incluye la original rectificada y su rectificativa de signo opuesto. No equivale al dinero cobrado.</li>
      <li>Cobros netos: pagos completados posteriores al lead, menos devoluciones. Cada pago se cuenta una vez. Los cobros de pacientes que ya habían pagado antes del lead se muestran aparte.</li>
      <li>ROAS nuevos: cobros de pacientes sin pagos previos registrados ÷ gasto de Meta. El ROAS asociado incluye también los pacientes previos y puede reflejar otros ingresos. No mide beneficio neto.</li>
      <li>El retorno queda pendiente si falta el gasto del periodo o de una campaña. El día en curso puede cambiar cuando Meta actualice el gasto.</li>
    </ul></details>`;
  const $ = id => document.getElementById(id);
  const number = value => new Intl.NumberFormat('es-ES').format(Number(value) || 0);
  const money = value => value == null ? '—' : new Intl.NumberFormat('es-ES', {style:'currency', currency:'EUR'}).format(Number(value));
  const ratio = value => value == null ? '—' : new Intl.NumberFormat('es-ES', {minimumFractionDigits:2, maximumFractionDigits:2}).format(value) + '×';
  const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const date = value => value ? new Date(String(value).length === 10 ? value + 'T12:00:00' : value).toLocaleDateString('es-ES') : '—';
  const sum = (rows, key) => rows.reduce((total,row) => total + (Number(row[key]) || 0), 0);
  const cashNew = row => Number(row.cash || 0) - Number(row.cash_prior || 0);
  const headers = ['Campaña', 'Gasto Meta', 'Leads Atlas', 'Leads Meta', 'Valoraciones', '1.ª consultas', 'Trat. iniciados', 'Cierres', 'Importe aceptado', 'Facturación neta', 'Cobros netos', 'Coste por cierre', 'ROAS nuevos'];
  let report = null;
  let generation = 0;
  let lastLoaded = 0;
  let loading = false;

  function rowRatio(row, totalCash = false) {
    if (!report.spend_complete || !(Number(row.spend) > 0)) return null;
    return (totalCash ? Number(row.cash) : cashNew(row)) / Number(row.spend);
  }
  function render() {
    const rows = report.campaigns || [];
    const pending = report.pending || {};
    const paidRows = rows.filter(row => Number(row.spend) > 0);
    const spend = sum(rows, 'spend');
    const cash = sum(rows, 'cash');
    const invoiced = sum(rows, 'invoiced_amount');
    const invoicesAvailable = report.invoice_tracking === true;
    const newCash = sum(paidRows, 'cash') - sum(paidRows, 'cash_prior');
    const totalRatio = report.spend_complete && spend > 0 ? newCash / spend : null;
    const associatedRatio = report.spend_complete && spend > 0 ? sum(paidRows, 'cash') / spend : null;
    const kpis = [
      ['Inversión Meta', rows.some(row => row.spend != null) ? money(spend) : 'Pendiente', `Gasto registrado hasta ${date(report.spend_to)}`],
      ['Leads de Atlas', number(sum(rows, 'leads')), `${number(sum(rows, 'linked_leads'))} con ficha localizada`],
      ['Valoraciones / 1.ª consultas', number(sum(rows, 'visits')), 'Pacientes con visita realizada'],
      ['Tratamientos cerrados', number(sum(rows, 'treatments_closed')), `${number(sum(rows, 'started_treatments'))} tratamientos iniciados`],
      ['Importe de presupuestos aceptados', money(sum(rows, 'accepted_amount')), 'Valor aceptado, no necesariamente cobrado'],
      ['Facturación neta', invoicesAvailable ? money(invoiced) : 'Pendiente', invoicesAvailable ? 'Facturas emitidas menos rectificativas' : 'Pendiente de integrar facturas emitidas'],
      ['Cobros netos asociados', money(cash), `${money(sum(rows,'cash_prior'))} de pacientes previos`],
      ['ROAS pacientes nuevos', ratio(totalRatio), totalRatio == null ? 'Gasto pendiente de completar' : `${ratio(associatedRatio)} incluyendo pacientes previos`],
    ];
    $('roas-kpis').innerHTML = kpis.map(([label,value,note]) => `<div class="kpi"><small>${safe(label)}</small><b>${safe(value)}</b><span>${safe(note)}</span></div>`).join('');
    const notice = [];
    if (!report.spend_complete) notice.push(`El gasto disponible abarca ${date(report.spend_from)} – ${date(report.spend_to)}. El ROAS queda pendiente para el periodo seleccionado.`);
    if (rows.some(row => row.spend == null && (Number(row.leads)>0 || Number(row.cash)!==0))) notice.push('Las campañas sin gasto registrado tienen retorno pendiente. El ROAS total incluye únicamente campañas con gasto disponible.');
    $('roas-notice').hidden = !notice.length;
    $('roas-notice').textContent = notice.join(' ');
    const cells = row => {
      const rr = rowRatio(row);
      const associated = rowRatio(row, true);
      const cost = report.spend_complete && Number(row.spend)>0 && Number(row.treatments_closed)>0 ? money(Number(row.spend)/Number(row.treatments_closed)) : '—';
      const cashDetail = [];
      if (Number(row.cash_prior)) cashDetail.push(`${money(row.cash_prior)} de pacientes previos`);
      if (Number(row.cash_contact)) cashDetail.push(`${money(row.cash_contact)} por coincidencia de contacto`);
      return `<td><b>${safe(row.campaign_name)}</b>${row.campaign_id !== 'unassigned' ? `<span class="roas-small">${safe(row.campaign_id)}</span>` : ''}</td><td>${money(row.spend)}</td><td>${number(row.leads)}<span class="roas-small">${number(row.linked_leads)} localizados</span></td><td>${row.platform_leads == null ? '—' : number(row.platform_leads)}</td><td>${number(row.valuations)}</td><td>${number(row.first_consults)}</td><td>${number(row.started_treatments)}</td><td>${number(row.treatments_closed)}<span class="roas-small">${number(row.accepted_budgets)} presup. aceptados</span>${report.direct_lead_attribution ? `<span class="roas-small">${number(row.direct_attributed_patients)} atrib. directa</span>` : ''}</td><td>${money(row.accepted_amount)}</td><td>${invoicesAvailable ? money(row.invoiced_amount) : '—'}</td><td>${money(row.cash)}${cashDetail.map(detail=>`<span class="roas-small">${safe(detail)}</span>`).join('')}</td><td>${cost}</td><td class="roas-ratio">${ratio(rr)}${associated != null && Number(row.cash_prior) !== 0 ? `<span class="roas-small">${ratio(associated)} asociado</span>` : ''}</td>`;
    };
    $('roas-table').innerHTML = `<thead><tr>${headers.map(header=>`<th scope="col">${safe(header)}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.map(row=>`<tr>${cells(row)}</tr>`).join('') : `<tr><td colspan="${headers.length}">Sin campañas para este periodo.</td></tr>`}</tbody><tfoot><tr><td>Total</td><td>${rows.some(row=>row.spend!=null)?money(spend):'—'}</td><td>${number(sum(rows,'leads'))}</td><td>${rows.some(row=>row.platform_leads!=null)?number(sum(rows,'platform_leads')):'—'}</td><td>${number(sum(rows,'valuations'))}</td><td>${number(sum(rows,'first_consults'))}</td><td>${number(sum(rows,'started_treatments'))}</td><td>${number(sum(rows,'treatments_closed'))}</td><td>${money(sum(rows,'accepted_amount'))}</td><td>${invoicesAvailable ? money(invoiced) : '—'}</td><td>${money(cash)}</td><td>—</td><td class="roas-ratio">${ratio(totalRatio)}</td></tr></tfoot>`;
    const directResolved=Number(pending.patients_resolved_by_direct_lead||0);
    const directNote=report.direct_lead_attribution===true&&directResolved?` ${number(directResolved)} paciente${directResolved===1?'':'s'} resuelto${directResolved===1?'':'s'} mediante vínculo directo al lead.`:'';
    $('roas-pending').textContent = `Pendientes de atribución: ${number(pending.leads_without_patient)} leads sin ficha localizada, ${number(pending.leads_without_campaign)} sin campaña verificada, ${number(pending.patients_multiple_campaigns)} pacientes con varias campañas.${directNote} Cobros asociados a pacientes con campaña ambigua o sin identificar: ${money(pending.cash_unassigned || 0)}. Facturación neta sin campaña confirmada: ${invoicesAvailable ? money(pending.invoiced_unassigned || 0) : 'pendiente de integrar'}.`;
    $('roas-export').disabled = false;
  }
  async function load(request, payload) {
    const current = ++generation;
    loading = true;
    $('roas-state').textContent = 'Actualizando retorno…';
    $('roas-state').className = 'state';
    $('roas-export').disabled = true;
    // Avoid displaying an earlier period's numbers while filters change.
    report = null;
    $('roas-kpis').innerHTML = '';
    $('roas-table').innerHTML = '';
    $('roas-notice').hidden = true;
    $('roas-pending').textContent = '';
    try {
      const result = await request('marketing:campaign-roas', payload);
      if (current !== generation) return;
      if (!Array.isArray(result?.campaigns)) throw new Error('El informe no devolvió campañas.');
      report = result;
      lastLoaded = Date.now();
      render();
      $('roas-state').textContent = `Leads ${date(report.period_from)} – ${date(report.period_to)} · Gasto sincronizado ${report.spend_updated_at ? new Date(report.spend_updated_at).toLocaleString('es-ES') : 'sin datos'} · Actualizado ahora`;
    } catch (error) {
      if (current !== generation) return;
      $('roas-state').className = 'state err';
      $('roas-state').textContent = 'No se pudo cargar el retorno. ' + (error.message || 'Pulsa Actualizar para reintentar.');
    } finally {
      if (current === generation) loading = false;
    }
  }
  const csvValue = value => {
    const formatted = typeof value === 'number' ? String(value).replace('.', ',') : String(value ?? '');
    const guarded = typeof value === 'string' && /^[=+\-@\t\r]/.test(formatted) ? "'" + formatted : formatted;
    return '"' + guarded.replace(/"/g, '""') + '"';
  };
  $('roas-export').onclick = () => {
    if (!report) return;
    const columns = ['Campaña','ID Meta','Leads Atlas','Leads Meta','Leads localizados','Valoraciones','Primeras consultas','Tratamientos iniciados','Cierres','Pacientes atribuidos por lead directo','Presupuestos aceptados','Importe aceptado','Facturación neta','Gasto Meta','Cobros netos','Cobros pacientes previos','Cobros por coincidencia contacto','ROAS nuevos','ROAS asociado','Desde','Hasta','Última sincronización del gasto','Cobertura completa'];
    const rows = report.campaigns.map(row=>[row.campaign_name,row.campaign_id,row.leads,row.platform_leads,row.linked_leads,row.valuations,row.first_consults,row.started_treatments,row.treatments_closed,report.direct_lead_attribution===true?row.direct_attributed_patients:'',row.accepted_budgets,row.accepted_amount,report.invoice_tracking===true?row.invoiced_amount:'',row.spend,row.cash,row.cash_prior,row.cash_contact,rowRatio(row),rowRatio(row,true),report.period_from,report.period_to,report.spend_updated_at,report.spend_complete?'Sí':'No']);
    const csv = '\uFEFF' + [columns,...rows].map(row=>row.map(csvValue).join(';')).join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
    link.download = `retorno-campanas-${report.period_to || 'atlas'}.csv`;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),2000);
  };
  window.atlasCampaignRoas = {load, stale:()=>!loading && Date.now()-lastLoaded>60000};
})();
