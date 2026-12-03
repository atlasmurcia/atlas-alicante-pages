const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const agenda=fs.readFileSync(path.resolve(__dirname,'../modules/agenda.html'),'utf8');
const helper=agenda.match(/<script id="atlas-return-to-ficha-v1">([\s\S]*?)<\/script>/)?.[1];
assert(helper,'Falta el regreso al listado de la ficha');
const patient={remoteId:'synthetic-a',code:'TEST-A',name:'Paciente ficticio A'};
const row=(id,status='Pendiente')=>({id,patientRemoteId:patient.remoteId,patientCode:patient.code,status,date:'2030-12-10',time:'10:00',services:['Fisioterapia']});
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}),errors=[];
 try{
  const context=await browser.newContext();await context.route('**/*',route=>route.abort());
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<iframe></iframe><script>window.results=[];window.addEventListener("message",e=>{if(e.source===document.querySelector("iframe").contentWindow&&e.data.type==="atlas:patient-selected")results.push(e.data)})</script>');
  const frame=page.frames()[1];
  await frame.setContent('<div id="modalBack"></div><div id="cancelBack"></div><div id="drawer" class="open"></div><div id="drawerBackdrop" class="open"></div>');
  await frame.evaluate(rows=>{
   window.appointments=rows;window.centralRows=structuredClone(rows);window.requests=[];
   window.atlasPatientMatches=(a,p)=>a.patientRemoteId===p.remoteId;
   window.atlasCentralAppointmentFromRow=r=>r;
   window.atlasCentralRequest=async(action,params)=>{requests.push({action,params});if(window.fail)throw Error('Synthetic unavailable');if(window.defer)return new Promise(resolve=>window.resolveRequest=resolve);return centralRows};
  },[row('edit'),row('cancel'),{id:'foreign',patientRemoteId:'synthetic-b'}]);
  await frame.addScriptTag({content:helper});
  const begin=async(action='move',extra={})=>{await page.evaluate(data=>document.querySelector('iframe').contentWindow.postMessage(data,'*'),{type:'atlasAlicante:show-patient',returnToFicha:true,patient,appointmentId:'edit',appointmentAction:action,...extra});await frame.waitForTimeout(30)};
  const toggle=async(id,open)=>{await frame.evaluate(({id,open})=>document.getElementById(id).classList.toggle('open',open),{id,open});await frame.waitForTimeout(30)};
  const finish=async(id)=>{await toggle(id,true);await toggle(id,false)};
  const count=()=>page.evaluate(()=>results.length),waitCount=async(n)=>page.waitForFunction(n=>results.length===n,n);
  await begin();await toggle('modalBack',true);await frame.evaluate(()=>centralRows[0].time='11:00');await toggle('modalBack',false);await waitCount(1);
  let result=await page.evaluate(()=>results.at(-1));assert.equal(result.targetPanel,'agenda');assert.equal(result.openFicha,true);assert.equal(result.patient.remoteId,patient.remoteId);assert.equal(result.appointments[0].time,'11:00');assert.equal(result.appointments.length,2);
  // Siguiente acción desde el mismo listado con el estado confirmado por el servidor simulado.
  await begin('cancel');await toggle('cancelBack',true);await frame.evaluate(()=>centralRows[1].status='Cancelada usuario');await toggle('cancelBack',false);await waitCount(2);assert.equal((await page.evaluate(()=>results.at(-1))).appointments[1].status,'Cancelada usuario');
  await begin();await finish('modalBack');await waitCount(3);assert.equal((await page.evaluate(()=>results.at(-1))).appointments[0].time,'11:00');
  // No interrumpir mientras haya otro diálogo abierto.
  await begin();await toggle('modalBack',true);await toggle('cancelBack',true);await toggle('modalBack',false);await frame.waitForTimeout(600);assert.equal(await count(),3);await toggle('cancelBack',false);await waitCount(4);
  await begin('move',{returnToFicha:false});await finish('modalBack');await frame.waitForTimeout(600);assert.equal(await count(),4);
  // Una ventana distinta del contenedor no activa el regreso.
  await frame.evaluate(patient=>window.postMessage({type:'atlasAlicante:show-patient',patient,returnToFicha:true,appointmentAction:'move'},'*'),patient);await finish('modalBack');await frame.waitForTimeout(600);assert.equal(await count(),4);
  await frame.evaluate(()=>window.fail=true);await begin();await finish('modalBack');await waitCount(5);assert.equal((await page.evaluate(()=>results.at(-1))).appointments.length,2);await frame.evaluate(()=>window.fail=false);
  // Si cambia de paciente durante la recarga, se descarta la respuesta antigua.
  await frame.evaluate(()=>window.defer=true);await begin();await finish('modalBack');await frame.waitForFunction(()=>!!window.resolveRequest);await begin('move',{returnToFicha:false,patient:{remoteId:'synthetic-b',code:'TEST-B'}});await frame.evaluate(()=>{resolveRequest(centralRows);window.defer=false});await frame.waitForTimeout(100);assert.equal(await count(),5);
  await begin('reschedule');await finish('modalBack');await waitCount(6);
  assert.deepEqual(errors,[]);assert.equal((await frame.evaluate(()=>requests)).every(r=>r.action==='appointments:listForPatient'&&r.params.patientId==='synthetic-a'&&r.params.all),true);
  console.log('PASS: edición, cancelación sucesiva, volver sin guardar, diálogos, agenda directa, origen, recarga fallida, cambio de paciente y reprogramación. Datos ficticios; red bloqueada.');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
