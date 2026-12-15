'use strict';
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const agenda=read('modules/agenda.html'), ficha=read('modules/ficha.html'), shell=read('index.html');
const moduleCode=read('invoice-rectification.js');
const script=(html,id)=>html.match(new RegExp('<script id="'+id+'">([\\s\\S]*?)</script>'))[1];
const original={id:'synthetic-invoice',payment_id:'synthetic-payment',invoice_number:'DEMO-F1',invoice_type:'F1',issue_date:'2026-01-02',status:'issued',total:100,subtotal:95,tax_amount:5,
  lines:[{description:'Consulta ficticia',total:45,tax_rate:0,tax_treatment:'Exento'},{description:'Producto ficticio',total:55,tax_rate:10,tax_treatment:'IVA 10 % incluido'}]};
const demoOrigin='http://127.0.0.1:7766';

test('Alicante central bridge passes scoped V2 payload without legacy fallback',async()=>{
 const code=shell.slice(shell.indexOf("else if(m.action==='invoices:rectifyV2')"),shell.indexOf("else if(m.action==='invoices:rectify')"));
 const sandbox={payload:{invoiceId:'original',issueDate:'2026-12-15',mode:'amount',lineIndexes:[],amount:15,reason:'Caso ficticio',invoiceType:'R1',requestId:'retry'},calls:[],context:{organizationId:'org',clinicId:'clinic'}};
 const actual=await new vm.Script('(async()=>{let result;const m={action:"invoices:rectifyV2",payload},db={rpc:(...args)=>{calls.push(args);return {data:{id:"child"}}}};if(false){}'+code+';return result})()').runInNewContext(sandbox);
 assert.equal(actual.data.id,'child');
 const [[name,p]]=sandbox.calls;
 assert.equal(name,'atlas_rectify_sales_invoice_v2');assert.equal(p.p_organization_id,'org');assert.equal(p.p_clinic_id,'clinic');
 assert.equal(p.p_amount,15);assert.equal(p.p_issue_date,'2026-12-15');assert.equal(p.p_request_id,'retry');
 let count=0;for(const html of [agenda,ficha,shell])for(const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g))if(!/application\/json/.test(match[1])){new vm.Script(match[2]);count++;}
 assert.ok(count>100);new vm.Script(moduleCode);
});
test('opens issued bill in patient ficha and Caja; validates dates, selected concepts, retries and result without an external request',async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage();
  const external=[];
  await page.route('**/*',route=>{
   if(route.request().url()===demoOrigin+'/demo')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="facturacion"></div><div id="atlasFiscalBack"><div id="atlasFiscalSummary"></div><div id="atlasFiscalBody"></div></div>'});
   external.push(route.request().url());return route.abort();
  });
  await page.goto(demoOrigin+'/demo');
  await page.evaluate(invoice=>{
   window.currentAtlasPatient={remoteId:'synthetic-patient'};
   window.recordedCalls=[];window.demoInvoices=[invoice];window.failOnce=true;
   window.demoRequest=async(action,payload)=>{
    if(action==='invoices:rectificationDraftGet')return null;
    if(action==='payments:list')return [{id:'synthetic-payment'}];
    if(action==='invoices:listForPayments')return [{...invoice},{...invoice,id:'other-invoice',payment_id:'other-payment'}];
    if(action==='invoices:listForPayment'){if(payload.paymentId!=='synthetic-payment')throw Error('wrong fixture');return window.demoInvoices;}
    if(action!=='invoices:rectifyV2')throw Error('unexpected fixture action');
    recordedCalls.push(payload);
    if(failOnce){window.failOnce=false;throw Error('Error ficticio de confirmación');}
    const child={...invoice,id:'synthetic-credit',original_invoice_id:invoice.id,issue_date:payload.issueDate,invoice_number:'DEMO-R1',invoice_type:payload.invoiceType,rectification_reason:payload.reason,total:-55,lines:[{...invoice.lines[1],original_line_index:2}]};
    window.demoInvoices=[invoice,child];return child;
   };
   window.addEventListener('message',async event=>{
    const m=event.data||{};if(m.type!=='atlas:central-db-request')return;
    if(event.source!==window||event.origin!==location.origin)throw Error('Unexpected origin');
    try{window.postMessage({type:'atlas:central-db-response',requestId:m.requestId,ok:true,data:await demoRequest(m.action,m.payload)},location.origin);}
    catch(error){window.postMessage({type:'atlas:central-db-response',requestId:m.requestId,ok:false,error:error.message},location.origin);}
   });
   window.atlasCentralRequest=window.demoRequest;
  },original);
  await page.addScriptTag({content:moduleCode});
  await page.addScriptTag({content:script(ficha,'atlas-patient-invoice-rectification')});
  await page.getByRole('button',{name:'Consultar facturas emitidas'}).click();
  assert.equal(await page.waitForSelector('[data-open-issued]').then(el=>el.textContent()),'Abrir factura');
  await page.getByRole('button',{name:'Abrir factura'}).click();
  await page.getByRole('button',{name:'Preparar rectificativa'}).click();
  const form=page.locator('#atlasIssuedInvoices .atlas-rectification-form');
  const date=form.locator('input[name=issueDate]'),today=await date.inputValue();
  const mode=form.locator('select[name=mode]');
  assert.equal(await mode.locator('option[value=amount]').evaluate(el=>el.disabled),true);
  await mode.selectOption('concepts');await form.locator('input[value="2"]').check();
  await form.locator('textarea').fill('Devolución ficticia');
  assert.match(await form.locator('[data-preview]').innerText(),/-55,00/);
  await date.fill('2099-12-31');
  assert.equal(await form.getByRole('button',{name:'Confirmar y emitir rectificativa'}).isDisabled(),true);
  assert.equal(await page.evaluate(()=>recordedCalls.length),0);
  assert.equal(await form.getByRole('button',{name:'Guardar borrador sin emitir'}).isEnabled(),true);
  await date.fill(today);
  await form.getByRole('button',{name:'Confirmar y emitir rectificativa'}).click();
  await form.getByRole('alert').waitFor();
  assert.match(await form.getByRole('alert').innerText(),/ficticio/);
  await form.getByRole('button',{name:'Confirmar y emitir rectificativa'}).click();
  await page.getByRole('status').waitFor();
  assert.match(await page.getByRole('status').innerText(),/DEMO-R1/);
  const calls=await page.evaluate(()=>recordedCalls);
  assert.equal(calls.length,2);assert.equal(calls[0].requestId,calls[1].requestId);
  assert.deepEqual(calls[0].lineIndexes,[2]);assert.equal(calls[0].issueDate,today);assert.equal(calls[0].invoiceType,'R1');
  await page.addScriptTag({content:script(agenda,'atlas-fiscal-v136')});
  await page.evaluate(()=>atlasOpenIssuedFiscalDetail({id:'synthetic-payment',patient:'Ficticio',amount:100,receipt_number:10}));
  const caja=page.locator('#atlasFiscalBody');
  assert.match(await caja.innerText(),/Abonada parcialmente/);assert.match(await caja.innerText(),/DEMO-R1/);
  await caja.getByRole('button',{name:'Preparar rectificativa'}).click();
  assert.equal(await caja.locator('option[value=amount]').evaluate(el=>el.disabled),false);
  await caja.locator('select[name=mode]').selectOption('amount');
  await caja.getByLabel('Importe que se abona (IVA incluido)').fill('10.25');
  assert.match(await caja.locator('[data-preview]').innerText(),/-10,25/);
  assert.deepEqual(external,[]);
 }finally{await browser.close();}
});

test('future draft stays non-fiscal, reloads, handles changed balance and requires a distinct manual issue on the actual date',async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage();
  const external=[];
  await page.route('**/*',route=>{
   if(route.request().url()===demoOrigin+'/draft')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="atlasFiscalBack"><div id="atlasFiscalSummary"></div><div id="atlasFiscalBody"></div></div>'});
   external.push(route.request().url());return route.abort();
  });
  await page.goto(demoOrigin+'/draft');
  await page.evaluate(invoice=>{
   window.calls=[];window.saved=null;window.rev=0;window.invoices=[invoice];
   window.atlasCentralRequest=async(action,payload)=>{
    calls.push(action);
    if(action==='invoices:listForPayment')return invoices;
    if(action==='invoices:rectificationDraftGet')return saved;
    if(action==='invoices:rectificationDraftSave'){
     if((saved?.revision??null)!==payload.revision)throw Error('Revisión obsoleta de prueba');
     window.saved={...payload,revision:++rev,balanceChanged:false};return saved;
    }
    if(action==='invoices:rectificationDraftIssue'){
     if(!saved||saved.revision!==payload.revision||saved.balanceChanged||saved.issueDate!==atlasInvoiceRectification.madridToday())throw Error('Borrador de prueba no emitible');
     const child={...invoice,id:'synthetic-credit',original_invoice_id:invoice.id,issue_date:saved.issueDate,
      invoice_number:'DEMO-EMITIDA',rectification_reason:saved.reason,invoice_type:'R1',total:-100,
      lines:invoice.lines.map((l,i)=>({...l,original_line_index:i+1}))};
     window.invoices=[invoice,child];
     window.saved=null;
     return child;
    }
    throw Error('unsafe fixture action: '+action);
   };
  },original);
  await page.addScriptTag({content:moduleCode});await page.addScriptTag({content:script(agenda,'atlas-fiscal-v136')});
  await page.evaluate(()=>atlasOpenIssuedFiscalDetail({id:'synthetic-payment',patient:'Ficticio',amount:100}));
  async function edit(){await page.getByRole('button',{name:'Preparar rectificativa'}).click();await page.locator('.atlas-rectification-form').waitFor();}
  await edit();
  const date=page.getByLabel('Fecha de emisión'),today=await date.inputValue();
  const tomorrow=new Date(Date.parse(today+'T12:00:00Z')+86400000).toISOString().slice(0,10);
  const issue=page.getByRole('button',{name:'Confirmar y emitir rectificativa'});
  const saveButton=page.getByRole('button',{name:'Guardar borrador sin emitir'});
  await date.fill(tomorrow);await page.getByLabel('Motivo de la rectificación').fill('Revisión ficticia');
  assert.equal(await issue.isDisabled(),true);
  await saveButton.click();await page.locator('[data-draft-status]').getByText(/Borrador no emitido/).waitFor();
  assert.equal(await page.evaluate(()=>calls.filter(x=>x.endsWith('Issue')||x==='invoices:rectifyV2').length),0);
  await page.getByRole('button',{name:'Volver a la factura'}).click();await edit();
  assert.equal(await date.inputValue(),tomorrow);
  await date.fill(today);assert.equal(await issue.isDisabled(),true);
  await saveButton.click();await page.waitForFunction(()=>!document.querySelector('[type=submit]').disabled);
  await page.evaluate(()=>{saved.balanceChanged=true});
  await page.getByRole('button',{name:'Volver a la factura'}).click();await edit();
  assert.match(await page.locator('[data-draft-status]').innerText(),/El saldo cambió/);
  assert.equal(await issue.isDisabled(),true);assert.equal(await saveButton.isEnabled(),true);
  await saveButton.click();await page.waitForFunction(()=>!document.querySelector('[type=submit]').disabled);
  assert.equal(await page.evaluate(()=>calls.filter(x=>x.endsWith('Issue')||x==='invoices:rectifyV2').length),0);
  await issue.click();await page.getByRole('status').getByText(/DEMO-EMITIDA/).waitFor();
  assert.equal(await page.evaluate(()=>calls.filter(x=>x.endsWith('Issue')).length),1);
  assert.deepEqual(external,[]);
 }finally{await browser.close();}
});
