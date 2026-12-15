/* ATLAS: Rectificación fiscal por diferencias. The database is authoritative. */
(function (root) {
  'use strict';
  const dateParts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' });
  const madridToday = () => dateParts.format(new Date());
  const cents = value => Math.round(Number(value) * 100);
  const euro = value => (value / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function balance(original, children) {
    const source = Array.isArray(original.lines) ? original.lines : [];
    const amounts = source.map(line => cents(line.total));
    const remaining = cents(original.total) + children.reduce((sum, child) => sum + cents(child.total), 0);
    let known = amounts.length > 0 && amounts.every(Number.isSafeInteger) && amounts.reduce((sum, x) => sum + x, 0) === cents(original.total);
    for (const child of children) for (const line of child.lines || []) {
      const index = Number(line.original_line_index) - 1;
      const credit = cents(line.total);
      if (!Number.isInteger(index) || index < 0 || index >= amounts.length || !Number.isSafeInteger(credit)) known = false;
      else amounts[index] -= credit;
    }
    const partial = known && amounts.every(value => value >= 0) && source.every(line => cents(line.total) >= 0)
      && amounts.reduce((sum, x) => sum + x, 0) === remaining;
    const rates = new Set(source.filter((_, index) => amounts[index] > 0).map(line => String(Number(line.tax_rate ?? (line.kind === 'product' ? 10 : 0)))+':'+String(line.tax_treatment ?? '')));
    return { source, amounts, remaining, known, partial, amountAllowed: partial && rates.size === 1 };
  }
  function edit({host, original, children, request, onCancel, onIssued}) {
    const {source, amounts, remaining, known, partial, amountAllowed} = balance(original, children);
    const today = madridToday();
    const available = original.status === 'issued' && remaining > 0 && (known || !children.length);
    if (!available) return;
    host.innerHTML = `<form class="atlas-rectification-form">
      <h3>Preparar factura rectificativa</h3>
      <p>Factura original: <strong>${esc(original.invoice_number)}</strong> · ${esc(original.issue_date)}. Pendiente de abonar: <strong>${euro(remaining)}</strong>.</p>
      <div class="atlas-fiscal-grid">
        <label>Fecha de emisión<input type="date" name="issueDate" value="${today}" required aria-describedby="atlasRectificationDateNote"></label>
        <label>Tipo de abono<select name="mode"><option value="full">Abono total del saldo pendiente</option><option value="concepts" ${partial?'':'disabled'}>Abono parcial por conceptos</option><option value="amount" ${amountAllowed?'':'disabled'}>Abono parcial por importe</option></select></label>
        <p id="atlasRectificationDateNote" class="atlas-fiscal-full small muted">La fecha debe coincidir con el día real de emisión (hora peninsular). Elegir otra fecha no emite ni programa una factura.</p>
        <fieldset name="concepts" class="atlas-fiscal-full" hidden><legend>Conceptos que se abonan</legend>${source.map((line,index)=>amounts[index]>0?`<label class="atlas-rectification-concept"><input type="checkbox" name="lines" value="${index+1}"> ${esc(line.description || 'Concepto '+(index+1))} · ${euro(amounts[index])}</label>`:'').join('')}</fieldset>
        <label class="atlas-fiscal-full" data-amount-row hidden>Importe que se abona (IVA incluido)<input type="number" name="amount" min="0.01" max="${((remaining-1)/100).toFixed(2)}" step="0.01" disabled></label>
        ${!partial?'<p class="atlas-fiscal-full small">Esta factura no admite abonos parciales automáticos: no se puede atribuir el saldo de cada concepto con certeza.</p>':!amountAllowed?'<p class="atlas-fiscal-full small">La factura tiene distintos tratamientos de IVA. Para un abono parcial, selecciona los conceptos afectados.</p>':''}
        <p class="atlas-fiscal-full">Para abonos por devolución, reducción del precio o resolución de la operación. Tipo fiscal: ${original.invoice_type==='F2'?'R5 (factura simplificada)':'R1'}.</p>
        <label class="atlas-fiscal-full">Motivo de la rectificación<textarea name="reason" required maxlength="1000" rows="3"></textarea></label>
      </div>
      <p data-preview aria-live="polite"></p>
      <p data-error role="alert" hidden></p>
      <div class="actions"><button type="button" data-cancel>Volver a la factura</button><button type="submit" class="danger">Confirmar y emitir rectificativa</button></div>
    </form>`;
    const form = host.querySelector('form'), field = name => form.elements.namedItem(name);
    const submit = form.querySelector('[type=submit]'), cancel = form.querySelector('[data-cancel]'), error = form.querySelector('[data-error]');
    let inFlight = false, previous = null;
    const indexes = () => [...form.querySelectorAll('input[name=lines]:checked')].map(x => Number(x.value));
    const update = () => {
      const mode = field('mode').value;
      field('concepts').hidden = mode !== 'concepts';
      field('amount').closest('label').hidden = mode !== 'amount';
      field('amount').disabled = mode !== 'amount';
      field('amount').required = mode === 'amount';
      const total = mode === 'full' ? remaining : mode === 'concepts' ? indexes().reduce((sum, index) => sum + amounts[index-1], 0) : cents(field('amount').value);
      form.querySelector('[data-preview]').textContent = 'Importe de la rectificativa: ' + euro(Number.isSafeInteger(total) ? -total : 0);
      field('issueDate').setCustomValidity(field('issueDate').value && field('issueDate').value !== madridToday() ? 'La fecha debe ser el día real de emisión.' : '');
      return total;
    };
    form.addEventListener('input', () => { error.hidden = true; update(); });
    cancel.onclick = () => { if (!inFlight) onCancel(); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (inFlight) return;
      const total = update(), issueDate = field('issueDate').value;
      if (!form.reportValidity()) return;
      const mode = field('mode').value, reason = field('reason').value.trim(), invoiceType = original.invoice_type === 'F2' ? 'R5' : 'R1';
      const showError = message => { error.textContent = message; error.hidden = false; };
      if (!reason) return showError('Indica el motivo de la rectificación.');
      if (!Number.isSafeInteger(total) || total <= 0 || (mode !== 'full' && total >= remaining)) return showError('El importe parcial debe ser positivo e inferior al saldo pendiente. Para abonarlo entero, elige abono total.');
      if (mode === 'concepts' && !partial || mode === 'amount' && !amountAllowed) return showError('Selecciona una modalidad compatible con la factura.');
      const payload = {invoiceId:original.id, issueDate, mode, lineIndexes:mode==='concepts'?indexes():[], amount:mode==='amount'?total/100:null, reason, invoiceType};
      const fingerprint = JSON.stringify(payload);
      if (previous && previous.fingerprint !== fingerprint) return showError('No se confirmó la emisión anterior. Vuelve a abrir la factura y comprueba el historial antes de cambiar estos datos.');
      if (!previous) previous = {fingerprint, requestId:crypto.randomUUID()};
      inFlight = true;
      for (const control of form.querySelectorAll('button,input,textarea,select')) control.disabled = true;
      submit.textContent = 'Emitiendo…';
      try {
        const issued = await request('invoices:rectifyV2', {...payload, requestId:previous.requestId});
        if (!issued?.id || issued.original_invoice_id !== original.id) throw Error('El servidor no confirmó una rectificativa vinculada.');
        onIssued(issued);
      } catch (failure) {
        showError('No se pudo confirmar la emisión: '+String(failure?.message || failure)+'. Reintenta con los mismos datos o vuelve a abrir la factura.');
      } finally {
        inFlight = false;
        for (const control of form.querySelectorAll('button,input,textarea,select')) control.disabled = false;
        submit.textContent = 'Confirmar y emitir rectificativa';
        update();
      }
    };
    update();
    field('issueDate').focus();
  }
  root.atlasInvoiceRectification = { balance, edit, madridToday };
})(typeof window === 'undefined' ? globalThis : window);
