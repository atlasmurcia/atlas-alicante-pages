const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const baseReport = {
  period_from: '2026-07-01', period_to: '2026-12-22', spend_from: '2026-07-01', spend_to: '2026-12-22', spend_complete: true,
  spend_updated_at: '2026-12-22T06:00:00Z', invoice_tracking: true, direct_lead_attribution: true,
  pending: {leads_without_patient: 2, leads_without_campaign: 1, patients_multiple_campaigns: 1, patients_resolved_by_direct_lead: 1, cash_unassigned: 90, invoiced_unassigned: 60},
  campaigns: [
    {campaign_id:'12345', campaign_name:'Campaña de prueba', leads:10, linked_leads:8, platform_leads:12, spend:100, visits:5, valuations:4, first_consults:1, started_treatments:3, accepted_budgets:2, accepted_amount:2500, invoiced_amount:300, direct_attributed_patients:1, treatments_closed:3, cash:400, cash_prior:100, cash_contact:80},
    {campaign_id:'67890', campaign_name:'Campaña sin gasto', leads:2, linked_leads:1, platform_leads:null, spend:null, visits:1, valuations:1, first_consults:0, started_treatments:0, accepted_budgets:0, accepted_amount:0, invoiced_amount:0, direct_attributed_patients:0, treatments_closed:0, cash:30, cash_prior:0, cash_contact:0},
  ],
};
const parentHtml = `<!doctype html><meta charset="utf-8"><iframe id="marketing" style="width:100%;height:100vh;border:0" src="/modules/marketing.html"></iframe><script>
const report = ${JSON.stringify(baseReport)};
window.addEventListener('message', e => {
  const m = e.data || {};
  if (m.type === 'atlas:central-module-ready') { e.source.postMessage({type:'atlas:central-ready'}, '*'); return; }
  if (m.type !== 'atlas:central-db-request') return;
  const data = m.action === 'marketing:campaign-roas' ? {...report,spend_complete:!m.payload.from || m.payload.from >= report.spend_from} : {campaigns:[],leads:[],spend:[],unattributed:{}};
  e.source.postMessage({type:'atlas:central-db-response',requestId:m.requestId,ok:true,data}, '*');
});
</script>`;
const server = http.createServer((req,res) => {
  const pathname = new URL(req.url,'http://localhost').pathname;
  if (pathname === '/') { res.setHeader('content-type','text/html;charset=utf-8'); return res.end(parentHtml); }
  const file = path.resolve(root,'.'+pathname);
  if (!file.startsWith(root+path.sep) || !fs.existsSync(file)) { res.statusCode=404; return res.end(); }
  res.setHeader('content-type',file.endsWith('.html')?'text/html':file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'application/octet-stream');
  res.end(fs.readFileSync(file));
});
(async()=> {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url=`http://127.0.0.1:${server.address().port}`;
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:950}});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort());
    await page.goto(url);
    const frame=page.frameLocator('#marketing');
    await frame.locator('#roas-table tbody tr').first().waitFor();
    assert.match(await frame.locator('#roas-table tbody tr').first().innerText(),/3,00×/);
    assert.match(await frame.locator('#roas-table tbody tr').first().innerText(),/4,00× asociado/);
    assert.match(await frame.locator('#roas-table tbody tr').nth(1).innerText(),/Campaña sin gasto/);
    assert.match(await frame.locator('#roas-pending').innerText(),/1 pacientes con varias campañas/);
    assert.match(await frame.locator('#roas-pending').innerText(),/1 paciente resuelto mediante vínculo directo al lead/);
    assert.match(await frame.locator('#roas-pending').innerText(),/60,00/);
    assert.match(await frame.locator('#roas-table tbody tr').first().innerText(),/2\.500,00/);
    assert.match(await frame.locator('#roas-table tbody tr').first().innerText(),/300,00/);
    assert.match(await frame.locator('#roas-kpis').innerText(),/430,00/);
    assert.match(await frame.locator('#roas-kpis').innerText(),/3,00×/);
    assert.equal(await frame.locator('#operational').evaluate(element=>element.open),false);
    if(process.env.ROAS_SCREENSHOT) await page.screenshot({path:process.env.ROAS_SCREENSHOT,fullPage:true});
    const [download]=await Promise.all([page.waitForEvent('download'),frame.locator('#roas-export').click()]);
    const csv=fs.readFileSync(await download.path(),'utf8');
    assert.match(csv,/ROAS nuevos/);
    assert.match(csv,/Facturación neta/);
    assert.match(csv,/Pacientes atribuidos por lead directo/);
    assert.match(csv,/Campaña de prueba/);
    await frame.locator('[data-range="year"]').click();
    await frame.locator('#roas-notice').waitFor({state:'visible'});
    assert.match(await frame.locator('#roas-notice').innerText(),/ROAS queda pendiente/);
    assert.doesNotMatch(await frame.locator('#roas-table tbody tr').first().innerText(),/3,00×/);
    await frame.locator('#operational summary').first().click();
    await frame.locator('#state').filter({hasText:/Actualizado/}).waitFor();
    assert.deepEqual(errors,[]);
    console.log('Marketing ROAS: cálculo, cobertura, exportación y embudo operativo verificados.');
  } finally { await browser.close(); server.close(); }
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
