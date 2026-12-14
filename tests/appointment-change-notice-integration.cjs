const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const flow=require('../modules/appointment-change-notice.js'),source=fs.readFileSync(__dirname+'/../modules/agenda.html','utf8');
const extract=(start,end)=>source.slice(source.indexOf(start)+start.length,source.indexOf(end,source.indexOf(start))).trim();
const handlerCode=extract("document.getElementById('saveBtn').onclick=","document.getElementById('newBtn').onclick");
const persistCode=extract(' window.atlasPersistAppointmentCentral=',' window.atlasSaveAppointmentComment=');
const before={id:'local',centralId:'40000000-0000-0000-0000-000000000001',patientRemoteId:'30000000-0000-0000-0000-000000000001',date:'2027-02-01',time:'09:00',status:'Pendiente',history:[]},after={...before,date:'2027-02-02',time:'11:00',history:[]};
function handlerHarness({choice=null,existing=true,changed=true,reject=false}={}){
 const events=[],nodes=new Map(),button={disabled:false,textContent:'Guardar'},original=structuredClone(before),candidate=structuredClone(changed?after:before);if(!existing)candidate.centralId=null;
 const node=id=>{if(!nodes.has(id))nodes.set(id,{value:id==='mStatus'?'Pendiente':'',classList:{remove:()=>events.push('close')}});return nodes.get(id)};
 const env={console:{error:()=>{}},structuredClone,Date,JSON,editingId:existing?'local':null,selectedPatientCode:'SYNTHETIC',appointments:existing?[original]:[],reschedulingCancelledAppointment:null,pendingModalAppointment:null,leadBookingContext:null,reprogrammingAppointment:null,document:{getElementById:node},readModal:()=>candidate,validateModal:()=>true,appointmentByUiKey:()=>original,agendaActorName:()=> 'Operador ficticio',logAgenda:()=>{},save:()=>events.push('local-save'),render:()=>{},requestAnimationFrame:()=>{},alert:m=>events.push(m)};
 env.window={atlasAppointmentChangeNotice:{...flow,choose:async(a,b)=>{if(!flow.changed(a,b))return null;events.push('question');return choice}},atlasPersistAppointmentCentral:async(a,op)=>{events.push(['persist',op]);if(reject)throw Error('Fallo sintético');return a}};
 const ctx=vm.createContext(env),handler=vm.runInContext('('+handlerCode+')',ctx);return{run:()=>handler.call(button),events,button,env,original};
}
(async()=>{
 let h=handlerHarness({choice:flow.CANCELLED});await h.run();assert.deepEqual(h.events,['question']);assert.equal(h.original.history.length,0);assert.equal(h.button.disabled,false);
 h=handlerHarness({choice:null});await h.run();assert.equal(h.events[0],'question');assert.equal(h.events[1][0],'persist');assert.equal(h.events[1][1],null);assert(h.events.includes('local-save'));
 const op={request_id:'60000000-0000-0000-0000-000000000001',appointment_id:before.centralId,previous_date:before.date,previous_time:before.time};
 h=handlerHarness({choice:op});await h.run();assert.equal(h.events[1][1],op);
 h=handlerHarness({changed:false});await h.run();assert(!h.events.includes('question'));assert(h.events.some(e=>Array.isArray(e)&&e[0]==='persist'));
 h=handlerHarness({existing:false});await h.run();assert(!h.events.includes('question'));assert(h.events.includes('local-save'));
 h=handlerHarness({choice:op,reject:true});await h.run();assert(!h.events.includes('local-save'));assert(!h.events.includes('close'));
 h=handlerHarness();h.button.disabled=true;await h.run();assert.equal(h.events.length,0);
 function persistenceHarness({reject=false,bad=false,notice=true}={}){
  const events=[],candidate=structuredClone(after),row={patient_id:before.patientRemoteId,starts_at:'2027-02-02T10:00:00Z',metadata:{},client_ref:'local'},saved={id:before.centralId,patient_id:before.patientRemoteId,starts_at:bad?'2027-02-03T10:00:00Z':row.starts_at,updated_at:'2027-01-30T10:00Z',client_ref:'local'};
  let release;const commit=new Promise(resolve=>release=resolve),noticeOp={...op,request_id:crypto.randomUUID()};
  const env={Date,JSON,Promise,Error,clearTimeout,setTimeout,ready:true,cancelling:false,syncing:false,loading:false,syncTimer:null,reloadTimer:null,syncRequested:false,remoteRefreshPending:false,appointments:[structuredClone(before)],same:(a,b)=>a===b,assertWritable:()=>{},toRow:()=>structuredClone(row),tell:()=>{},fingerprint:JSON.stringify,remoteByRef:new Map(),dirtyRefs:new Set(),localIso:()=> '2027-02-01T08:00:00Z',alert:m=>events.push(m),request:async(action,payload)=>{events.push(action);if(action==='appointments:upsertMany'){await commit;if(reject)throw Error('Fallo sintético');return[saved]}assert.equal(payload.appointmentId,before.centralId);return{status:'failed',error:'Fallo sintético de WhatsApp'}}};env.window={atlasAppointmentChangeNotice:flow};
  const fn=vm.runInContext('('+persistCode.replace(/;$/,'')+')',vm.createContext(env));return{run:()=>fn(candidate,notice?noticeOp:null),events,release};
 }
 let p=persistenceHarness(),work=p.run();await new Promise(r=>setImmediate(r));assert.deepEqual(p.events,['appointments:upsertMany']);p.release();await work;assert.equal(p.events[1],'appointments:notifyChanged');assert(p.events[2].includes('Cambio guardado en la agenda, pero WhatsApp'));
 for(const options of [{reject:true},{bad:true}]){p=persistenceHarness(options);work=p.run();p.release();await assert.rejects(work);assert(!p.events.includes('appointments:notifyChanged'))}
 p=persistenceHarness({notice:false});work=p.run();p.release();await work;assert.deepEqual(p.events,['appointments:upsertMany']);
 const dragStart=source.lastIndexOf(' window.dropAppointmentToCell=async function(target,time){'),drag=source.slice(dragStart,source.indexOf('})();',dragStart));assert(drag.includes('choose(appointment,moved)'));assert(drag.indexOf('choose(appointment,moved)')<drag.indexOf('atlasPersistAppointmentCentral(moved,changeNotice)'));
 const dragCode=drag.slice(drag.indexOf('=')+1).trim().replace(/;$/,'');
 for(const [choice,newTime,expectedQuestion,expectedSave] of [[flow.CANCELLED,'10:00',true,false],[null,'10:00',true,true],[op,'10:00',true,true],[null,'09:00',false,true]]){
  const events=[],appointment={...structuredClone(before),duration:30,resource:'Equipo A',resources:['Equipo A'],services:['Fisioterapia']};
  const env={draggedAppointment:{id:'local',source:'Equipo A'},appointments:[appointment],professionals:[],appointmentByUiKey:()=>appointment,mins:t=>Number(t.slice(0,2))*60+Number(t.slice(3)),timeStr:m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0'),blockFor:()=>null,appointmentWithinProfessionalSchedule:()=>({ok:true}),conflictsFor:()=>[],agendaActorName:()=> 'Operador ficticio',logAgenda:()=>{},save:()=>events.push('saved'),render:()=>{},alert:m=>events.push(m),Date,Set,JSON};
  env.window={atlasAppointmentChangeNotice:{...flow,choose:async(a,b)=>{if(!flow.changed(a,b))return null;events.push('question');return choice}},atlasPersistAppointmentCentral:async(a,n)=>events.push('persist')};
  const drop=vm.runInContext('('+dragCode+')',vm.createContext(env));await drop('Equipo B',newTime);assert.equal(events.includes('question'),expectedQuestion);assert.equal(events.includes('persist'),expectedSave);
 }
 console.log('actual appointment form + central persistence integration: cancel, silent, send choice, new/no-time unchanged, double click, await commit, partial WhatsApp failure and malformed reply OK');
})().catch(error=>{console.error(error);process.exit(1)});
