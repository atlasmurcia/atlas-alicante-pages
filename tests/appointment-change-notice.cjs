const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const flow=require('../modules/appointment-change-notice.js');
const before={centralId:'40000000-0000-0000-0000-000000000001',patientRemoteId:'30000000-0000-0000-0000-000000000001',date:'2027-02-01',time:'09:00',status:'Pendiente',services:['Fisioterapia']};
const after={...before,date:'2027-02-02',time:'11:00'},op={request_id:'50000000-0000-0000-0000-000000000001',appointment_id:before.centralId};
const row={patient_id:before.patientRemoteId,starts_at:'2027-02-02T10:00:00Z',metadata:{history:[]}},saved={id:before.centralId,patient_id:before.patientRemoteId,starts_at:row.starts_at,updated_at:'2027-01-30T10:00:00Z'};
(async()=>{
 assert(flow.changed(before,after));assert(flow.changed(before,{...before,time:'10:00'}));
 for(const a of [{...before},{...before,notes:'Cambio de nota'},{...before,duration:45},{...before,professional:'Otro profesional'}])assert(!flow.changed(before,a));
 assert(!flow.changed(null,after));assert(!flow.changed({...before,centralId:null},after));assert(!flow.changed({...before,status:'Cancelada'},after));assert(!flow.changed(before,{...after,status:'Cancelada'}));assert(!flow.changed(before,{...after,patientRemoteId:'otro'}));assert(!flow.changed({...before,therapy:'Aviso',services:['Aviso']},after));
 assert.equal(await flow.choose(before,before),null); // No dialog or DOM access for non-time edits.
 const first=flow.stage(op,row,'2027-02-01T08:00:00Z');first.metadata.history.push('mutación local');
 assert.equal(flow.stage(op,{...row,metadata:{history:['reintento']}},'2027-02-01T08:00:00Z').metadata.history.length,0);
 assert.deepEqual(row.metadata,{history:[]});
 for(const bad of [{},{...saved,id:'otra'},{...saved,patient_id:'otro'},{...saved,starts_at:'2027-02-03T10:00Z'},{...saved,updated_at:null}])assert.throws(()=>flow.verify(op,row,bad));
 let sends=0;const alerts=[],request=async(action,payload)=>{sends++;assert.equal(action,'appointments:notifyChanged');assert.equal(payload.requestId,op.request_id);return{status:'sent'}};
 await assert.rejects(flow.afterSaved(op,row,{...saved,starts_at:'otra'},request,()=>{}));assert.equal(sends,0);
 await Promise.all([flow.afterSaved(op,row,saved,request,m=>alerts.push(m)),flow.afterSaved(op,row,saved,request,m=>alerts.push(m))]);assert.equal(sends,1);assert(alerts.every(x=>x.includes('Cambio guardado')));
 const failed={...op,request_id:'50000000-0000-0000-0000-000000000002'};let tries=0;
 const fail=async()=>{tries++;throw Error('Respuesta perdida')};assert.equal((await flow.afterSaved(failed,row,saved,fail,m=>alerts.push(m))).status,'uncertain');await flow.afterSaved(failed,row,saved,fail,()=>{});assert.equal(tries,1);assert(alerts.at(-1).includes('no se reenvía'));
 assert(flow.outcome({status:'failed',error:'Sin teléfono'}).includes('Sin teléfono'));assert(flow.outcome({status:'sending'}).includes('en proceso'));
 const {createNotifier,message,TEXT,normalizePhone}=await import('../server-proposals/appointment-change-whatsapp/edge/notify.mjs');
 assert.equal(message('2027-02-02T10:00:00Z'),TEXT.replace('[FECHA]','02/02/2027').replace('[HORA]','11:00'));
 assert(message('2027-07-02T10:00:00Z').includes('12:00'));assert(!message('2027-02-02T10:00Z').includes('01/02'));
 assert.equal(normalizePhone('+34 600 000 000'),'34600000000');assert.throws(()=>normalizePhone('600000000/699999999'));
 function harness(overrides={}){
  const n={id:'notice',request_id:op.request_id,appointment_id:before.centralId,organization_id:'org',clinic_id:'clinic',patient_id:before.patientRemoteId,previous_starts_at:'2027-02-01T08:00Z',starts_at:row.starts_at,appointment_updated_at:'fixture-revision',status:'queued'};let count=0;
  const deps={getIntent:async()=>({...n}),authorize:async()=>true,claim:async()=>{if(n.status!=='queued')return null;n.status='sending';return{id:n.id}},finish:async(id,status,error,provider)=>{Object.assign(n,{status,error_message:error,provider_message_id:provider})},currentAppointment:async()=>({organization_id:'org',clinic_id:'clinic',patient_id:n.patient_id,starts_at:n.starts_at,updated_at:n.appointment_updated_at,status:'pending'}),patient:async()=>({phone:'600000000',first_name:'Ficticio'}),noContact:async()=>false,lastInbound:async()=>({created_at:'2027-01-30T10:00Z'}),now:()=>Date.parse('2027-01-30T11:00Z'),send:async payload=>{count++;assert.equal(payload.text,message(n.starts_at));return{ok:true,providerId:'synthetic-provider'}},...overrides};
  return{run:createNotifier(deps),n,sends:()=>count,deps};
 }
 const input={requestId:op.request_id,appointmentId:before.centralId,clinicId:'clinic'},h=harness();
 const concurrent=await Promise.all([h.run(input),h.run(input),h.run(input)]);assert.equal(h.sends(),1);assert(concurrent.some(r=>r.status==='sent'));assert.equal((await h.run(input)).status,'sent');assert.equal(h.sends(),1);
 for(const overrides of [{authorize:async()=>false},{patient:async()=>({phone:''})},{noContact:async()=>true},{lastInbound:async()=>null},{lastInbound:async()=>({created_at:'2027-01-29T11:00Z'})},{currentAppointment:async()=>null},{currentAppointment:async()=>({organization_id:'org',clinic_id:'clinic',patient_id:before.patientRemoteId,starts_at:row.starts_at,updated_at:'later-revision-same-slot',status:'pending'})},{currentAppointment:async()=>({organization_id:'org',clinic_id:'clinic',patient_id:before.patientRemoteId,starts_at:'2027-02-04T10:00Z',status:'pending'})}]){
  const h=harness(overrides);try{const r=await h.run(input);assert.equal(r.status,'failed')}catch(e){assert.equal(e.message,'Sin permiso para avisar al paciente')}assert.equal(h.sends(),0);
 }
 const lost=harness({send:async()=>{throw Error('Respuesta perdida')}});assert.equal((await lost.run(input)).status,'uncertain');assert.equal((await lost.run(input)).status,'uncertain');
 const reject=harness({send:async()=>({ok:false,definitiveFailure:true,error:'Rechazado'})});assert.equal((await reject.run(input)).status,'failed');assert.equal((await reject.run(input)).status,'failed');
 const failedLog=harness({finish:async()=>{throw Error('Registro no disponible')}});assert.equal((await failedLog.run(input)).status,'uncertain');assert.equal((await failedLog.run(input)).status,'sending');assert.equal(failedLog.sends(),1);
 const wrong=harness();await assert.rejects(wrong.run({...input,clinicId:'otra'}));assert.equal(wrong.sends(),0);
 console.log('appointment change notice: UI policy, confirmation, exact copy, Madrid DST, concurrent/replayed send and failure cases OK');
})().catch(error=>{console.error(error);process.exit(1)});
