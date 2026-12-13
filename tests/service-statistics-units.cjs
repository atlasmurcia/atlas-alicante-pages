'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const agenda = fs.readFileSync(path.join(__dirname, '../modules/agenda.html'), 'utf8');
  const moduleScript = agenda.match(/<script id="atlas-v136-accurate-service-statistics">([\s\S]*?)<\/script>/)[1];
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort());
    await page.setContent('<main id="salesStatsBody"></main>');
    await page.evaluate(() => {
      window.renderActiveSalesReport = () => {};
      window.salesStatsRange = () => ({start:'2026-12-01',end:'2026-12-13'});
      window.statsFilterHtml = html => html || '';
      window.statsPieHtml = () => '';
      window.hesc = String;
      window.money = value => String(value);
      window.statisticsExportRows = [];
      window.activeStatisticsSection = 'Ventas';
      window.activeStatisticsReport = 'Por servicios';
      window.alicanteTherapyPrices = {};
      window.appointments = [];
      window.sales = {
        categories:['FISIO CONTROL','TRACCIÓN'],
        services:[{name:'Fisioterapia',category:'FISIO CONTROL'},{name:'Osteopatía',category:'FISIO CONTROL'},{name:'Tracción',category:'TRACCIÓN'}]
      };
      const base = {paid_at:'2026-12-10T12:00:00Z',payment_type:'full'};
      window.atlasCentralRequest = async (action, payload) => {
        if(action==='appointments:list')return [{status:'completed',services:['Fisioterapia','Osteopatía']}];
        if(action!=='sales:report'||payload.includeServiceUnits!==true)throw Error('Consulta de estadísticas incorrecta');
        return [
          {...base,id:'directo',amount:100,metadata:{kind:'direct_sale',invoice_lines:[
            {kind:'service',description:'Fisioterapia',quantity:10,amount:100},
            {kind:'service',description:'Osteopatía',quantity:12,amount:0}
          ]}},
          {...base,id:'cita',amount:30,metadata:{kind:'appointment',invoice_lines:[
            {kind:'service',description:'Fisioterapia · 2026-12-10 11:00',amount:30}
          ]}},
          {...base,id:'abono',budget_id:'presupuesto',amount:25,metadata:{kind:'budget',invoice_lines:[
            {kind:'service',description:'Tracción',quantity:10,amount:25}
          ]},budget_quantities:{total:100,budget_lines:[{service_name:'Tracción',sessions:10,unit_price:10,discount:0}]}}
        ];
      };
    });
    await page.addScriptTag({content:moduleScript});
    await page.evaluate(() => renderActiveSalesReport());
    const rows = await page.evaluate(() => statisticsExportRows);
    assert.deepEqual(rows.find(row => row[1]==='Fisioterapia').slice(2,5),[1,11,130]);
    assert.deepEqual(rows.find(row => row[1]==='Osteopatía').slice(2,5),[1,0,0]);
    assert.deepEqual(rows.find(row => row[1]==='Tracción').slice(2,5),[0,2.5,25]);
    assert.deepEqual(rows.find(row => row[0]==='TOTAL CLASIFICADO').slice(2,5),[2,13.5,155]);
    assert.match(await page.locator('table').innerText(),/13,5/);
    await page.evaluate(async () => {activeStatisticsReport='Por categorías';await renderActiveSalesReport()});
    const category = await page.evaluate(() => statisticsExportRows.find(row => row[0]==='FISIO CONTROL'&&row[1]===''));
    assert.deepEqual(category.slice(2,5),[2,11,130]);
    console.log('Unidades por servicio, categoría, prorrateo y exportación: correcto.');
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1});
