const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {createBackoff} = require('../modules/central-load-policy.js');
const root = path.join(__dirname, '..');
const agenda = fs.readFileSync(path.join(root, 'modules/agenda.html'), 'utf8');
const shell = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('OK ' + name); }
const flush = async () => { for (let i=0; i<30; i++) await Promise.resolve(); };
function clockHarness() {
  let time=100000, serial=0;
  const timers=new Map(),intervals=[];
  const clock={
    Date: class extends Date { static now() { return time; } },
    Math: Object.assign(Object.create(Math), {random:()=>0}),
    setTimeout(fn,delay=0) { const id=++serial;timers.set(id,{fn,at:time+delay});return id; },
    clearTimeout(id) { timers.delete(id); },
    intervals,setInterval(fn) { intervals.push(fn);return ++serial; }, clearInterval() {},
    policy(options={}) { return createBackoff({...options, now:()=>time, random:()=>0}); },
    async advance(ms) {
      const end=time+ms;
      for (let i=0; i<1000; i++) {
        const next=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
        if(!next)break;
        time=next[1].at;timers.delete(next[0]);next[1].fn();await flush();
      }
      time=end;await flush();
    }
  };
  return clock;
}
function patientHarness() {
  const clock=clockHarness(), listeners=new Map(), requests=[], held=[];
  let failure='synthetic pool timeout',hold=false,patientRows=null;
  const s={...clock, console:{error(){},warn(){}},ATLASCentralLoadPolicy:{createBackoff:()=>clock.policy()},
    patientMaster:[],customPatients:[],deletedPatientCodes:new Set(),appointments:[],selectedId:null,
    atlasPatientNameDisplay:v=>v||'',renders:0,renderPatientsTable(){},render(){s.renders++},
    document:{hidden:false,body:{appendChild(){}},createElement(){return {classList:{add(){},remove(){}}};},getElementById(){return null;}},
    addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,[]);listeners.get(type).push(fn);},
    dispatchEvent(event){for(const fn of listeners.get(event.type)||[])fn(event);},
    ATLAS_CHILD_CENTRAL_CONTEXT:{organizationId:'synthetic-org',clinicId:'synthetic-clinic',userId:'synthetic-user'},
    alert(){throw new Error('Background load must not display a blocking alert');}
  };
  s.window=s;
  const respond=m=>{for(const fn of listeners.get('message')||[])fn({data:m});};
  s.parent={postMessage(m){if(m.type!=='atlas:central-db-request')return;requests.push(m);const reply=()=>respond({type:'atlas:central-db-response',requestId:m.requestId,ok:!failure,error:failure,data:failure?null:typeof patientRows==='function'?patientRows(m):patientRows||[{id:'patient-synthetic',patient_number:1,first_name:'Prueba'}]});if(typeof hold==='function'?hold(m):hold)held.push(reply);else Promise.resolve().then(reply);}};
  vm.createContext(s);vm.runInContext(agenda.match(/<script id="atlas-central-patients-v10">([\s\S]*?)<\/script>/)[1],s);
  return {s,clock,requests,emit:respond,rows(value){patientRows=value;},fail(value){failure=value;},hold(value){hold=value;},release(){for(const fn of held.splice(0))fn();}};
}
function loaderHarness() {
  const clock=clockHarness();let fail=false,patientReady=true,appointmentCalls=0,patientCalls=0;
  const s={...clock,centralReadPolicy:clock.policy(),console:{error(){}},Event:class {constructor(type){this.type=type;}},
    moduleVisible:true,document:{hidden:false},ready:false,loading:false,syncing:false,cancelling:false,dirtyRefs:new Set(),
    currentDate:'2026-12-22',remoteByRef:new Map(),appointments:[],lastCentralSignature:'',lastCentralRefreshAt:0,
    loadedWindowStart:'',loadedWindowEnd:'',syncRequested:false,remoteRefreshPending:false,
    addDays(date,count){const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+count);return d.toISOString().slice(0,10);},
    isoStart:date=>date,tell(){},setInitialCalendarLoadState(){},clearInitialCalendarLoadState(){},
    request(){appointmentCalls++;return fail?Promise.reject(new Error('synthetic pool timeout')):Promise.resolve([{id:'synthetic-appointment',patient_id:'patient-synthetic',client_ref:'synthetic-ref',updated_at:'r1'}]);},
    fromRow:row=>({id:row.id,centralRef:row.client_ref,patientRemoteId:row.patient_id}),clientRef:row=>row.centralRef,
    sameAppointmentSlot:()=>false,toRow:row=>({client_ref:row.centralRef}),fingerprint:()=>'',baseSave(){},render(){},queueSync(){},requestCentralRefresh(){}
  };
  s.window={ATLAS_PATIENTS_READY_PROMISE:Promise.resolve(false),atlasEnsureCentralPatients(){patientCalls++;return Promise.resolve(patientReady);},dispatchEvent(){}};
  const start=agenda.indexOf('async function loadCentral(anchor=currentDate');
  const end=agenda.indexOf('\n const baseCentralRender',start);
  vm.createContext(s);vm.runInContext(agenda.slice(start,end)+';this.load=loadCentral;',s);
  return {s,clock,fail(value){fail=value;},patients(value){patientReady=value;},calls:()=>({appointmentCalls,patientCalls})};
}
function directoryHarness() {
  const clock=clockHarness(),queries=[];let hold=false,failTable='',waiters=[];
  const s={...clock,AbortController,context:{organizationId:'synthetic-org',clinicId:'synthetic-clinic',userId:'synthetic-user'},patientDirectoryInflight:new Map(),addSignedUrls:async rows=>rows,
    db:{from(table){const q={table,columns:'',signal:null,filters:[]};queries.push(q);const c={select(value){q.columns=value;return c;},eq(){return c;},is(){return c;},in(column,ids){q.filters.push([column,ids]);return c;},order(){return c;},abortSignal(signal){q.signal=signal;return c;},range(){return new Promise(resolve=>{const respond=()=>resolve({data:table==='patients'?[{id:'patient-synthetic',patient_number:1}]:[],error:table===failTable?{message:'synthetic failure'}:null});q.signal.addEventListener('abort',()=>resolve({data:null,error:{message:'aborted'}}),{once:true});if(hold)waiters.push(respond);else respond();});}};return c;}}
  };
  const start=shell.indexOf(' async function loadPatientDirectory('),end=shell.indexOf(' async function loadAppointmentRows(',start);
  vm.createContext(s);vm.runInContext(shell.slice(start,end)+';this.load=loadPatientDirectory;',s);
  return {s,clock,queries,hold(value){hold=value;},fail(table){failTable=table;},release(){for(const fn of waiters.splice(0))fn();}};
}
function appointmentReadHarness(){
  const clock=clockHarness(),queries=[];let hold=true;
  const s={...clock,AbortController,context:{organizationId:'synthetic-org',clinicId:'synthetic-clinic'},
    appointmentListCache:new Map(),appointmentListInflight:new Map(),
    db:{from(){const q={};queries.push(q);const c={select(){return c;},eq(){return c;},is(){return c;},gte(){return c;},lt(){return c;},order(){return c;},abortSignal(signal){q.signal=signal;return c;},range(){return new Promise(resolve=>{q.signal.addEventListener('abort',()=>resolve({data:null,error:{message:'aborted'}}),{once:true});if(!hold)resolve({data:[],error:null});});}};return c;}}
  };
  const start=shell.indexOf(' async function loadAppointmentRows('),end=shell.indexOf(' async function showLogin()',start);
  vm.createContext(s);vm.runInContext(shell.slice(start,end)+';this.load=loadAppointmentRows;',s);
  return {s,clock,queries,release(){hold=false;}};
}
async function run() {
  await test('Retries wait progressively, cap at one minute, and reset after success',async()=>{
    const c=clockHarness(),p=c.policy();
    for(const delay of [5000,10000,20000,40000,60000,60000]){assert.equal(p.failed(),delay);await c.advance(delay);assert.equal(p.wait(),0);}
    p.succeeded();assert.equal(p.failed(),5000);
  });
  await test('Many simultaneous patient loads produce one request',async()=>{
    const h=patientHarness();h.fail(null);h.hold(true);
    const pending=Array.from({length:20},()=>h.s.atlasEnsureCentralPatients());await flush();assert.equal(h.requests.length,1);
    h.release();assert((await Promise.all(pending)).every(Boolean));assert.equal(h.s.patientMaster.length,1);
  });
  await test('A failed patient load recovers without an alert or a page reload',async()=>{
    const h=patientHarness();assert.equal(await h.s.atlasEnsureCentralPatients(),false);
    assert.equal(await h.s.ATLAS_PATIENTS_READY_PROMISE,false);
    for(let i=0;i<10;i++)await h.s.atlasEnsureCentralPatients();assert.equal(h.requests.length,1);
    await h.clock.advance(5000);h.fail(null);assert.equal(await h.s.atlasEnsureCentralPatients(),true);
    assert.equal(h.requests.length,2);assert.equal(h.s.patientMaster[0].name,'Prueba');
  });
  await test('Hidden pages do not start a patient load',async()=>{
    const h=patientHarness();h.s.document.hidden=true;assert.equal(await h.s.atlasEnsureCentralPatients(),false);assert.equal(h.requests.length,0);
  });
  await test('Patient refreshes missed while hidden recover on return to the page',async()=>{
    const h=patientHarness();h.fail(null);await h.s.atlasEnsureCentralPatients();assert.equal(h.requests.length,1);
    h.s.document.hidden=true;h.emit({type:'atlas:central-invoices-changed'});await flush();assert.equal(h.requests.length,1);
    h.s.document.hidden=false;for(const tick of h.clock.intervals)tick();await flush();assert.equal(h.requests.length,2);
  });
  await test('Failed patient readiness never produces a falsely loaded empty agenda',async()=>{
    const h=loaderHarness();h.patients(false);await h.s.load();assert.equal(h.s.ready,false);assert.equal(h.s.appointments.length,0);
    for(let i=0;i<10;i++)await h.s.load();assert.equal(h.calls().appointmentCalls,1);
    await h.clock.advance(5000);h.patients(true);await h.s.load();assert.equal(h.s.ready,true);assert.equal(h.s.appointments[0].patientRemoteId,'patient-synthetic');
  });
  await test('A stale rejected readiness flag does not prevent later recovery',async()=>{
    const h=loaderHarness();await h.s.load();assert.equal(h.s.ready,true);assert.equal(h.calls().patientCalls,1);
  });
  await test('Refresh failures preserve appointments and back off instead of polling each second',async()=>{
    const h=loaderHarness();await h.s.load();const saved=JSON.stringify(h.s.appointments);h.fail(true);await h.s.load(undefined,true);
    for(let i=0;i<4;i++){await h.clock.advance(1000);await h.s.load(undefined,true);}
    assert.equal(h.calls().appointmentCalls,2);assert.equal(JSON.stringify(h.s.appointments),saved);
    await h.clock.advance(1000);h.fail(false);await h.s.load(undefined,true);assert.equal(h.calls().appointmentCalls,3);assert.equal(h.s.centralReadPolicy.wait(),0);
  });
  await test('Appointment errors never start a patient-directory request',async()=>{
    const h=loaderHarness();h.fail(true);await h.s.load();assert.equal(h.calls().patientCalls,0);assert.equal(h.s.loading,false);
  });
  await test('Malformed appointment responses are errors and preserve the previous agenda',async()=>{
    const h=loaderHarness();await h.s.load();const saved=JSON.stringify(h.s.appointments);h.s.request=async()=>null;await h.s.load(undefined,true);assert.equal(JSON.stringify(h.s.appointments),saved);assert(h.s.centralReadPolicy.wait()>0);
  });
  await test('The parent coalesces duplicate reads even when child request IDs change',async()=>{
    const h=directoryHarness();h.hold(true);const a=h.s.load(),b=h.s.load();await flush();assert.equal(h.queries.length,4);h.release();const [x,y]=await Promise.all([a,b]);assert.equal(x,y);assert.equal(x.data.length,1);assert.equal(h.s.patientDirectoryInflight.size,0);
  });
  await test('Parent timeouts abort all directory pages and free the in-flight slot',async()=>{
    const h=directoryHarness();h.hold(true);const pending=h.s.load({patientIds:['patient-synthetic']});await flush();await h.clock.advance(25000);const result=await pending;
    assert.equal(result.error.code,'ATLAS_READ_TIMEOUT');assert(h.queries.every(q=>q.signal.aborted));assert.equal(h.s.patientDirectoryInflight.size,0);
    h.hold(false);assert.equal((await h.s.load()).data.length,1);
  });
  await test('A failed supplementary read does not publish an incomplete patient directory',async()=>{
    const h=directoryHarness();h.fail('payments');const result=await h.s.load();assert.equal(result.error.message,'synthetic failure');assert.equal(result.data.length,0);assert(h.queries.every(q=>q.signal.aborted));
  });
  await test('Different users and directory modes do not share reads',async()=>{
    const h=directoryHarness();h.hold(true);const pending=[h.s.load()];h.s.context={...h.s.context,userId:'synthetic-user-b'};pending.push(h.s.load());pending.push(h.s.load({paymentTotalsOnly:true}));await flush();assert.equal(h.s.patientDirectoryInflight.size,3);h.release();await Promise.all(pending);
  });
  await test('Revision probes back off on server errors and keep deletion notifications',async()=>{
    const clock=clockHarness(),events=[];let calls=0,failure=true,revision='r1';
    const s={...clock,context:{organizationId:'synthetic-org',clinicId:'synthetic-clinic'},document:{hidden:false},
      centralRefreshInFlight:false,centralProbePolicy:clock.policy({baseDelay:30000,maxDelay:120000}),
      lastAppointmentRevision:'',lastSettingsRevision:'',lastInvoiceRevision:'',lastBudgetRevision:null,
      appointmentListCache:new Map(),clearPatientReadCache(){},console:{warn(){}},
      agendaFrame:{contentWindow:{postMessage:m=>events.push(m.type)}},fichaFrame:{contentWindow:{postMessage(){}}},
      db:{from(){calls++;const chain={select(){return chain;},eq(){return chain;},order(){return chain;},limit(){return chain;},maybeSingle(){return Promise.resolve({data:{updated_at:revision},error:failure?{code:'PGRST003'}:null});}};return chain;}}
    };
    vm.createContext(s);vm.runInContext(shell.split('\n').find(line=>line.trim().startsWith('async function checkCentralChanges('))+';this.probe=checkCentralChanges;',s);
    await s.probe();assert.equal(calls,4);for(let i=0;i<20;i++)await s.probe();assert.equal(calls,4);
    await clock.advance(30000);await s.probe();assert.equal(s.centralProbePolicy.wait(),60000);
    await clock.advance(60000);failure=false;await s.probe();assert.equal(s.centralProbePolicy.wait(),0);
    revision='deletion-r2';await s.probe();assert(events.includes('atlas:central-appointments-changed'));
  });
  await test('Timed-out appointment windows are aborted, coalesced and available to retry',async()=>{
    const h=appointmentReadHarness(),payload={from:'2026-12-01T00:00:00Z',to:'2027-01-01T00:00:00Z'};
    const a=h.s.load(payload),b=h.s.load(payload);await flush();assert.equal(h.queries.length,1);
    await h.clock.advance(50000);assert.equal((await a).error.code,'ATLAS_READ_TIMEOUT');assert.equal((await b).error.code,'ATLAS_READ_TIMEOUT');
    assert.equal(h.queries[0].signal.aborted,true);assert.equal(h.s.appointmentListInflight.size,0);assert.equal(h.s.appointmentListCache.size,0);
    h.release();assert.equal((await h.s.load(payload)).error,null);assert.equal(h.queries.length,2);
  });
  await test('Session readiness defers the complete directory until appointments have rendered',async()=>{
    const h=patientHarness();h.fail(null);h.emit({type:'atlas:central-ready',...h.s.ATLAS_CHILD_CENTRAL_CONTEXT});await flush();
    for(const tick of h.clock.intervals)tick();await flush();assert.equal(h.requests.length,0);
    assert.equal(await h.s.atlasEnsureCentralPatients(['patient-synthetic']),true);assert.equal(h.requests.length,1);
    assert.equal(h.requests[0].payload.patientIds[0],'patient-synthetic');assert.equal(h.s.ATLAS_PATIENT_DIRECTORY_COMPLETE,false);
    h.s.dispatchEvent({type:'atlas:central-appointments-loaded'});await h.clock.advance(1500);
    assert.equal(h.requests.length,2);assert.equal(h.requests[1].payload.patientIds,undefined);assert.equal(h.s.ATLAS_PATIENT_DIRECTORY_COMPLETE,true);
  });
  await test('A slow full directory never blocks patients needed by a newly selected day',async()=>{
    const h=patientHarness();h.fail(null);h.rows(m=>(m.payload.patientIds||['patient-synthetic','patient-next']).map((id,i)=>({id,patient_number:i+1,first_name:id})));
    await h.s.atlasEnsureCentralPatients(['patient-synthetic']);h.hold(m=>!m.payload.patientIds);
    h.s.dispatchEvent({type:'atlas:central-appointments-loaded'});await h.clock.advance(1500);
    assert.equal(h.s.ATLAS_PATIENT_DIRECTORY_COMPLETE,false);assert.equal(await h.s.atlasEnsureCentralPatients(['patient-next']),true);
    assert(h.s.patientMaster.some(p=>p.remoteId==='patient-next'));h.release();await flush();assert.equal(h.s.ATLAS_PATIENT_DIRECTORY_COMPLETE,true);
  });
  await test('Scoped patient reads retain contact data and financial affiliation fields',async()=>{
    const h=patientHarness();h.fail(null);h.rows([{id:'patient-synthetic',patient_number:1,first_name:'Prueba',phone:'SYNTHETIC',email:'synthetic@example.invalid',income:1500,debt:20}]);
    assert.equal(await h.s.atlasEnsureCentralPatients(['patient-synthetic']),true);const p=h.s.patientMaster[0];
    assert.equal(p.phone,'SYNTHETIC');assert.equal(p.email,'synthetic@example.invalid');assert.equal(p.collectedTotal,1500);assert.equal(p.debt,20);assert.equal(p.clubThresholdReached,true);
  });
  await test('Missing required patients remain an error rather than rendering unlinked appointments',async()=>{
    const h=patientHarness();h.fail(null);assert.equal(await h.s.atlasEnsureCentralPatients(['missing-synthetic']),false);assert.equal(h.s.patientMaster.length,0);
  });
  await test('Longer background reads are not restarted at the old 25 or 30 second limits',async()=>{
    const h=patientHarness();h.fail(null);h.hold(true);let finished=false;
    const pending=h.s.atlasEnsureCentralPatients().then(value=>{finished=true;return value;});await h.clock.advance(30000);
    assert.equal(finished,false);assert.equal(h.requests.length,1);h.release();assert.equal(await pending,true);
  });
  await test('All supporting reads are restricted to the same required patient IDs',async()=>{
    const h=directoryHarness();await h.s.load({patientIds:['patient-synthetic']});assert.equal(h.queries.length,4);
    for(const q of h.queries){assert.equal(q.filters.length,1);assert.equal(q.filters[0][0],q.table==='patients'?'id':'patient_id');assert.equal(q.filters[0][1][0],'patient-synthetic');}
  });
  await test('Empty and oversized patient scopes never query the full directory',async()=>{
    const h=directoryHarness();assert.equal((await h.s.load({patientIds:[]})).data.length,0);assert.equal(h.queries.length,0);
    assert.equal((await h.s.load({patientIds:Array.from({length:101},(_,i)=>'synthetic-'+i)})).error.code,'ATLAS_PATIENT_SCOPE');assert.equal(h.queries.length,0);
  });
  await test('Larger required patient sets are fetched in bounded batches',async()=>{
    const h=patientHarness();h.fail(null);h.rows(m=>m.payload.patientIds.map((id,i)=>({id,patient_number:i+1,first_name:'Prueba'})));
    assert.equal(await h.s.atlasEnsureCentralPatients(Array.from({length:205},(_,i)=>'synthetic-'+i)),true);
    assert.deepEqual(h.requests.map(r=>r.payload.patientIds.length),[100,100,5]);assert.equal(h.s.patientMaster.length,205);
  });
  await test('Only the first day blocks initial rendering; later refreshes widen the window',async()=>{
    const h=loaderHarness();await h.s.load();assert.equal(h.s.loadedWindowStart,'2026-12-22');assert.equal(h.s.loadedWindowEnd,'2026-12-22');
    await h.s.load(undefined,true);assert.equal(h.s.loadedWindowStart,'2026-12-08');assert.equal(h.s.loadedWindowEnd,'2027-01-05');
  });
  for(const file of ['index.html','modules/agenda.html'])for(const m of fs.readFileSync(path.join(root,file),'utf8').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
    if(/\bsrc=/.test(m[1])||/type=["'](?:application\/json|importmap)/.test(m[1]))continue;new vm.Script(m[2],{filename:file});
  }
  console.log(passed+' synthetic recovery scenarios passed; all inline scripts parse.');
}
module.exports=run();
module.exports.catch(error=>{console.error(error);process.exitCode=1;});
