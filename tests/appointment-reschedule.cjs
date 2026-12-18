const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),verify=require(root+'/modules/appointment-reschedule.js').verify,agenda=fs.readFileSync(root+'/modules/agenda.html','utf8'),ficha=fs.readFileSync(root+'/modules/ficha.html','utf8');
const shell=fs.readFileSync(root+(fs.existsSync(root+'/atlas.html')?'/atlas.html':'/index.html'),'utf8');
const original={id:'synthetic-source',status:'cancelled',patient_id:'synthetic-patient',starts_at:'2027-02-01T10:00:00Z',ends_at:'2027-02-01T10:30:00Z',services:['Terapia ficticia'],resources:['Equipo ficticio'],professionals:['Profesional ficticio'],notes:'Nota ficticia'};
const saved={...original,id:'synthetic-replacement',status:'pending',starts_at:'2027-02-02T10:00:00Z',ends_at:'2027-02-02T10:30:00Z',client_ref:'reschedule:synthetic-source',updated_at:'2026-12-02T08:00:00Z',metadata:{reprogrammedFrom:{id:original.id}},cancelled_at:null,cancellation_reason:null};const result={original,appointment:saved},current={centralId:original.id},wanted={...saved};
assert.equal(verify(result,current,wanted),saved);let checks=1;
for(const changes of [{id:original.id},{status:'cancelled'},{patient_id:'other'},{starts_at:'2027-02-03T10:00:00Z'},{ends_at:'2027-02-02T10:45:00Z'},{professionals:[]},{resources:[]},{services:[]},{notes:'different'},{cancelled_at:'2026-12-02'},{deleted_at:'2026-12-02'},{client_ref:'different'},{metadata:{reprogrammedFrom:{id:'other'}}},{updated_at:null},{forced:true},{metadata:{planConflict:true,reprogrammedFrom:{id:original.id}}}]){assert.throws(()=>verify({...result,appointment:{...saved,...changes}},current,wanted));checks++}
assert.throws(()=>verify({...result,original:{...original,status:'pending'}},current,wanted));checks++;
const i=shell.indexOf("    else if(m.action==='appointments:rescheduleCancelled')"),j=shell.indexOf("    else if(m.action===",i+20),bridge=shell.slice(i,j).replace('else if','if');assert(i>=0&&j>i);
async function call(error=null,origin='https://synthetic.invalid',foreign=false){let clears=0,calls=0;const messages=[],frame={postMessage:m=>messages.push(m)};const c={m:{action:'appointments:rescheduleCancelled',payload:{id:original.id,startsAt:saved.starts_at,endsAt:saved.ends_at}},e:{source:foreign?{}:frame,origin},location:{origin:'https://synthetic.invalid'},agendaFrame:{contentWindow:frame},fichaFrame:{contentWindow:frame},context:{organizationId:'synthetic-org',clinicId:'synthetic-clinic'},atlasActorName:()=> 'Actor ficticio',appointmentListCache:{clear:()=>clears++},db:{rpc:async(name,p)=>{calls++;assert.equal(name,'atlas_rebook_cancelled_appointment');assert.equal(p.p_organization_id,'synthetic-org');assert.equal(p.p_clinic_id,'synthetic-clinic');return{data:error?null:result,error}}}};const answer=await vm.runInNewContext('(async()=>{let result;'+bridge+';return result})()',c);return{answer,clears,calls,messages}}
(async()=>{let r=await call();assert.equal(r.calls,1);assert.equal(r.clears,1);assert.equal(r.messages.length,2);checks++;
 r=await call({code:'PGRST202',message:'Missing RPC'});assert.match(r.answer.error.message,/instalación revisada/);assert.equal(r.clears,0);assert.equal(r.messages.length,0);checks++;
 await assert.rejects(()=>call(null,'https://foreign.invalid'),/solo se permite/);await assert.rejects(()=>call(null,'https://synthetic.invalid',true),/solo se permite/);checks+=2;
 assert.match(ficha,/appointmentAction:'reschedule'/);assert.doesNotMatch(ficha,/copyAppointment:\{\.\.\.appointment\}/);assert.match(agenda,/wasRescheduling\)\{currentDate=a.date/);assert.match(agenda,/for\(const confirmedRow of \[result.original,saved\]\)/);assert.match(agenda,/original seguirá cancelada/);assert.match(shell,/origin:location.origin,data:\{type:'atlas:central-db-request'/);checks++;

 // Exercise the real agenda handler, including its write guard, with no live services.
 const guardStart=agenda.indexOf(' function assertWritable('),guardEnd=agenda.indexOf('\n',guardStart);
 assert(guardStart>=0,'The central agenda must define its write guard');
 const handlerStart=agenda.indexOf(' window.atlasRescheduleCancelledAppointmentCentral=async function(candidate){'),handlerEnd=agenda.indexOf('\n };',handlerStart);
 assert(handlerStart>=0&&handlerEnd>handlerStart);
 async function rebook(source,serverResult=result){
  let requests=0,saves=0;
  const c={window:{atlasAppointmentReschedule:{verify}},appointments:[source],same:(a,b)=>String(a)===String(b),ready:true,cancelling:false,syncing:false,loading:false,syncTimer:null,reloadTimer:null,syncRequested:false,remoteRefreshPending:false,clearTimeout,Date,Map,Set,remoteByRef:new Map(),dirtyRefs:new Set(),toRow:()=>wanted,clientRef:a=>a.centralRef,fromRow:row=>({...row,centralId:row.id,status:row.status==='cancelled'?'Cancelada':'Pendiente'}),request:async(action,payload)=>{requests++;assert.equal(action,'appointments:rescheduleCancelled');assert.equal(payload.id,original.id);assert.equal(payload.startsAt,wanted.starts_at);return serverResult},baseSave:()=>saves++,tell:()=>{},fingerprint:()=>'',queueSync:()=>{},requestCentralRefresh:()=>{}};
  vm.runInNewContext(agenda.slice(guardStart,guardEnd)+'\n'+agenda.slice(handlerStart,handlerEnd+4),c);
  let value,error;try{value=await c.window.atlasRescheduleCancelledAppointmentCentral({id:source.id})}catch(e){error=e}
  return{value,error,requests,saves,context:c};
 }
 const source={id:'synthetic-local',centralId:original.id,centralRef:'synthetic-ref',status:'Cancelada',centralUpdatedAt:'2026-12-01T10:00:00Z'};
 let runtime=await rebook(source);assert.ifError(runtime.error);assert.equal(runtime.value.centralId,saved.id);assert.equal(runtime.requests,1);assert.equal(runtime.saves,1);assert.equal(runtime.context.cancelling,false);assert.equal(runtime.context.appointments.length,2);checks++;
 for(const flags of [{historico:true},{metadata:{historico:true}}]){runtime=await rebook({...source,...flags});assert.match(runtime.error?.message||'',/histórica/);assert.equal(runtime.requests,0);assert.equal(runtime.saves,0);assert.equal(runtime.context.cancelling,false);checks++}
 runtime=await rebook({...source,status:'Pendiente'});assert.match(runtime.error?.message||'',/ya no está anulada/);assert.equal(runtime.requests,0);checks++;
 runtime=await rebook(source,{...result,appointment:{...saved,status:'cancelled'}});assert(runtime.error);assert.equal(runtime.saves,0);assert.equal(runtime.context.appointments.length,1);assert.equal(runtime.context.cancelling,false);checks++;


 // Los seguimientos presenciales reservan tiempo clínico y no se ocultan como llamadas.
 const contactStart=agenda.indexOf('function atlasIsNonClinicalContactAppointment(item){'),contactEnd=agenda.indexOf('\nfunction conflictsInSet',contactStart);
 const durationStart=agenda.indexOf('function professionalDuration(a){'),durationEnd=agenda.indexOf('\n\n\nconst professionalCompetencies',durationStart);
 assert(contactStart>=0&&contactEnd>contactStart&&durationStart>=0&&durationEnd>durationStart);
 const clinicalContext={normalizeSearch:s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase(),therapyProfessionalDurations:{'Seguimiento presencial':30,'Seguimiento readaptación':30},therapiesWithoutProfessional:new Set()};
 vm.createContext(clinicalContext);vm.runInContext(agenda.slice(contactStart,contactEnd)+'\n'+agenda.slice(durationStart,durationEnd),clinicalContext);
 for(const service of ['Seguimiento presencial','Seguimiento readaptación']){
  const appointment={services:[service],therapy:service,professional:'Profesional ficticio',duration:30};
  assert.equal(clinicalContext.atlasIsNonClinicalContactAppointment(appointment),false);
  assert.equal(clinicalContext.professionalDuration(appointment),30);checks++;
 }
 for(const service of ['Aviso','Avisos','Llamada seguimiento · 15 días','Seguimiento telefónico']){
  assert.equal(clinicalContext.atlasIsNonClinicalContactAppointment({services:[service]}),true);
  assert.equal(clinicalContext.professionalDuration({services:[service],therapy:service,professional:'Profesional ficticio',duration:30}),0);checks++;
 }

 console.log(checks+' reschedule confirmation, bridge security, cache refresh and safe missing-server checks passed');})().catch(e=>{console.error(e);process.exitCode=1});
