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
  async function edit(options) {
    if (!options.enableDrafts) return render(options);
    const {host, original, request, onCancel} = options;
    const loading = document.createElement('p');
    loading.textContent = 'Consultando el borrador de rectificativa…';
    loading.setAttribute('role','status');
    host.replaceChildren(loading);
    try {
      const draft = await request('invoices:rectificationDraftGet',{invoiceId:original.id});
      if (host.contains(loading)) render({...options,savedDraft:draft});
    } catch (failure) {
      if (!host.contains(loading)) return;
      loading.textContent = 'No se pudo consultar el borrador: '+String(failure?.message || failure)+'.';
      const back = document.createElement('button');
      back.type = 'button'; back.textContent = 'Volver a la factura'; back.onclick = onCancel;
      host.appendChild(back);
    }
  }
  function render({host, original, children, request, onCancel, onIssued, enableDrafts=false, savedDraft=null}) {
    const {source, amounts, remaining, known, partial, amountAllowed} = balance(original, children);
    const today = madridToday();
    const available = original.status === 'issued' && remaining > 0 && (known || !children.length);
    if (!available) return;
    host.innerHTML = `<form class="atlas-rectification-form">
      <h3>Preparar factura rectificativa</h3>
      ${enableDrafts?'<p data-draft-status aria-live="polite"></p>':''}
      <p>Factura original: <strong>${esc(original.invoice_number)}</strong> · ${esc(original.issue_date)}. Pendiente de abonar: <strong>${euro(remaining)}</strong>.</p>
      <div class="atlas-fiscal-grid">
        <label>Fecha de emisión<input type="date" name="issueDate" value="${today}" required aria-describedby="atlasRectificationDateNote"></label>
        <label>Tipo de abono<select name="mode"><option value="" disabled>Elige una modalidad disponible</option><option value="full" selected>Abono total del saldo pendiente</option><option value="concepts" ${partial?'':'disabled'}>Abono parcial por conceptos</option><option value="amount" ${amountAllowed?'':'disabled'}>Abono parcial por importe</option></select></label>
        <p id="atlasRectificationDateNote" class="atlas-fiscal-full small muted">${enableDrafts?'Si eliges una fecha futura, guarda un borrador. Tendrás que volver y confirmar la emisión ese día. No se asignará numeración ni se enviará nada hoy.':'La fecha debe coincidir con el día real de emisión (hora peninsular). Elegir otra fecha no emite ni programa una factura.'}</p>
        <fieldset name="concepts" class="atlas-fiscal-full" hidden><legend>Conceptos que se abonan</legend>${source.map((line,index)=>amounts[index]>0?`<label class="atlas-rectification-concept"><input type="checkbox" name="lines" value="${index+1}"> ${esc(line.description || 'Concepto '+(index+1))} · ${euro(amounts[index])}</label>`:'').join('')}</fieldset>
        <label class="atlas-fiscal-full" data-amount-row hidden>Importe que se abona (IVA incluido)<input type="number" name="amount" min="0.01" max="${((remaining-1)/100).toFixed(2)}" step="0.01" disabled></label>
        ${!partial?'<p class="atlas-fiscal-full small">Esta factura no admite abonos parciales automáticos: no se puede atribuir el saldo de cada concepto con certeza.</p>':!amountAllowed?'<p class="atlas-fiscal-full small">La factura tiene distintos tratamientos de IVA. Para un abono parcial, selecciona los conceptos afectados.</p>':''}
        <p class="atlas-fiscal-full">Para abonos por devolución, reducción del precio o resolución de la operación. Tipo fiscal: ${original.invoice_type==='F2'?'R5 (factura simplificada)':'R1'}.</p>
        <label class="atlas-fiscal-full">Motivo de la rectificación<textarea name="reason" required maxlength="1000" rows="3"></textarea></label>
      </div>
      <p data-preview aria-live="polite"></p>
      <p data-error role="alert" hidden></p>
      <div class="actions"><button type="button" data-cancel>Volver a la factura</button>${enableDrafts?'<button type="button" data-delete-draft hidden>Eliminar borrador</button><button type="button" data-save-draft>Guardar borrador sin emitir</button>':''}<button type="submit" class="danger">Confirmar y emitir rectificativa</button></div>
    </form>`;
    const form = host.querySelector('form'), field = name => form.elements.namedItem(name);
    const submit = form.querySelector('[type=submit]'), cancel = form.querySelector('[data-cancel]'), error = form.querySelector('[data-error]');
    const save = form.querySelector('[data-save-draft]'), deleteDraft = form.querySelector('[data-delete-draft]');
    let inFlight = false, previous = null, draft = savedDraft;
    const indexes = () => [...form.querySelectorAll('input[name=lines]:checked')].map(x => Number(x.value));
    const showError = message => { error.textContent = message; error.hidden = false; };
    const data = () => {
      const mode = field('mode').value;
      return {invoiceId:original.id, issueDate:field('issueDate').value, mode,
        lineIndexes:mode==='concepts'?indexes():[], amount:mode==='amount'?cents(field('amount').value)/100:null,
        reason:field('reason').value.trim(), invoiceType:original.invoice_type === 'F2' ? 'R5' : 'R1'};
    };
    const sameDraft = p => !!draft && p.issueDate===draft.issueDate && p.mode===draft.mode && p.reason===draft.reason &&
      p.invoiceType===draft.invoiceType && p.amount===(draft.amount==null?null:Number(draft.amount)) &&
      JSON.stringify(p.lineIndexes)===JSON.stringify(draft.lineIndexes||[]);
    if(draft){
      field('issueDate').value=draft.issueDate;
      const option=[...field('mode').options].find(o=>o.value===draft.mode);
      field('mode').value=option&&!option.disabled?draft.mode:'';
      for(const check of form.querySelectorAll('input[name=lines]')) check.checked=(draft.lineIndexes||[]).includes(Number(check.value));
      field('amount').value=draft.amount??'';
      field('reason').value=draft.reason;
    }
    const lock = value => {
      inFlight=value;
      for (const control of form.querySelectorAll('button,input,textarea,select')) control.disabled=value;
    };
    const update = () => {
      const p=data(),mode=p.mode, actual=madridToday();
      field('concepts').hidden = mode !== 'concepts';
      field('amount').closest('label').hidden = mode !== 'amount';
      field('amount').disabled = mode !== 'amount' || inFlight;
      field('amount').required = mode === 'amount';
      const total = mode === 'full' ? remaining : mode === 'concepts' ? p.lineIndexes.reduce((sum, index) => sum + amounts[index-1], 0) : cents(field('amount').value);
      form.querySelector('[data-preview]').textContent = 'Importe de la rectificativa: ' + euro(Number.isSafeInteger(total) ? -total : 0);
      field('issueDate').setCustomValidity(p.issueDate && (enableDrafts?p.issueDate<actual:p.issueDate!==actual) ? (enableDrafts?'El borrador necesita una fecha de hoy o futura.':'La fecha debe ser el día real de emisión.') : '');
      if(enableDrafts){
        const note=form.querySelector('[data-draft-status]');
        const dirty=draft&&(draft.balanceChanged||!sameDraft(p));
        if(draft)note.textContent='Borrador no emitido · '+draft.issueDate+(draft.issueDate<actual?' · La fecha ya pasó; elige una nueva y guarda el borrador.':!p.mode?' · La modalidad guardada ya no está disponible. Elige otra y revisa el saldo.':draft.balanceChanged?' · El saldo cambió. Revisa y vuelve a guardar el borrador antes de emitir.':dirty?' · Hay cambios sin guardar.':'');
        else note.textContent='Sin borrador guardado.';
        submit.disabled=inFlight||(!previous&&(!p.mode||!p.issueDate||p.issueDate!==actual||dirty));
        save.disabled=inFlight||!!previous||!p.mode||!p.issueDate||p.issueDate<actual||(draft&&!draft.balanceChanged&&sameDraft(p));
        deleteDraft.hidden=!draft;
        deleteDraft.disabled=inFlight||!!previous;
      }
      return total;
    };
    function validate(){
      const total=update(),p=data();
      if (!form.reportValidity()) return null;
      if(!p.mode){showError('Elige una modalidad de abono disponible.');return null;}
      if (!p.reason){showError('Indica el motivo de la rectificación.');return null;}
      if (!Number.isSafeInteger(total) || total <= 0 || (p.mode !== 'full' && total >= remaining)){
        showError('El importe parcial debe ser positivo e inferior al saldo pendiente. Para abonarlo entero, elige abono total.');return null;
      }
      if (p.mode === 'concepts' && !partial || p.mode === 'amount' && !amountAllowed){
        showError('Selecciona una modalidad compatible con la factura.');return null;
      }
      return p;
    }
    form.addEventListener('input', () => { error.hidden = true; update(); });
    cancel.onclick = () => { if (!inFlight) onCancel(); };
    if(save)save.onclick=async()=>{
      if(inFlight||previous)return;
      const p=validate();if(!p)return;
      lock(true);save.textContent='Guardando borrador…';
      try{
        const result=await request('invoices:rectificationDraftSave',{...p,revision:draft?.revision??null});
        if(!result?.revision||result.invoiceId!==original.id)throw Error('El servidor no confirmó el borrador');
        draft=result;error.hidden=true;
      }catch(failure){
        showError('No se pudo guardar el borrador: '+String(failure?.message||failure)+'. Vuelve a abrir la factura si el borrador ha cambiado.');
      }finally{lock(false);save.textContent='Guardar borrador sin emitir';update();}
    };
    if(deleteDraft)deleteDraft.onclick=async()=>{
      if(!draft||inFlight||previous||!confirm('¿Eliminar el borrador no emitido? No se modificará ninguna factura.'))return;
      lock(true);
      try{
        if(await request('invoices:rectificationDraftDelete',{invoiceId:original.id,revision:draft.revision})!==true)
          throw Error('El servidor no confirmó la eliminación');
        draft=null;error.hidden=true;field('issueDate').value=madridToday();
      }catch(failure){showError('No se pudo eliminar el borrador: '+String(failure?.message||failure)+'.');}
      finally{lock(false);update();}
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (inFlight) return;
      const payload=validate();
      if(!payload)return;
      if(payload.issueDate!==madridToday())return showError('Espera al día elegido para confirmar la emisión o guarda un borrador con una nueva fecha.');
      if(draft&&(draft.balanceChanged||!sameDraft(payload)))return showError('Revisa y guarda los cambios en el borrador antes de emitir.');
      const action=draft?'invoices:rectificationDraftIssue':'invoices:rectifyV2';
      const params=draft?{invoiceId:original.id,revision:draft.revision}:payload;
      const fingerprint = JSON.stringify([action,params]);
      if (previous && previous.fingerprint !== fingerprint) return showError('No se confirmó la emisión anterior. Vuelve a abrir la factura y comprueba el historial antes de cambiar estos datos.');
      if (!previous) previous = {fingerprint, requestId:crypto.randomUUID()};
      lock(true);
      submit.textContent = 'Emitiendo…';
      try {
        const issued = await request(action, {...params, requestId:previous.requestId});
        if (!issued?.id || issued.original_invoice_id !== original.id) throw Error('El servidor no confirmó una rectificativa vinculada.');
        onIssued(issued);
      } catch (failure) {
        showError('No se pudo confirmar la emisión: '+String(failure?.message || failure)+'. Reintenta con los mismos datos o vuelve a abrir la factura.');
      } finally {
        lock(false);
        submit.textContent = 'Confirmar y emitir rectificativa';
        update();
      }
    };
    update();
    field('issueDate').focus();
  }
  root.atlasInvoiceRectification = { balance, edit, madridToday };
})(typeof window === 'undefined' ? globalThis : window);
