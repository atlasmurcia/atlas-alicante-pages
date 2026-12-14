const assert = require('node:assert/strict');
(async()=>{
 const {createAppointmentTransport}=await import('../server-proposals/appointment-change-whatsapp/edge/appointment-transport.mjs');
 for(const mode of ['ok','otherPatient','closed','stale','timeout','auditFailure']){
  const log=[],claims=[];let sends=0;
  const send=createAppointmentTransport({
   connection:async()=>({phone_number_id:'1234'}),hasProvider:()=>true,
   conversation:async()=>({id:'c',patient_id:mode==='otherPatient'?'other':'p'}),
   inbound:async()=>({id:'inbound'}),digest:async x=>x,
   reserve:async()=>{if(mode==='closed')throw Error('closed');return 'claim';},
   current:async()=>mode!=='stale',
   sendText:async()=>{sends++;if(mode==='timeout')throw Error('timeout');return {ok:true,providerId:'test-id'};},
   logMessage:async()=>{if(mode==='auditFailure')throw Error('audit');log.push('message');return 'id';},
   logPreview:async()=>log.push('preview'),closeClaim:async(_,s)=>claims.push(s),
  });
  const result=await send({clinicId:'test',patientId:'p',to:'600000001',text:'Ficticio',appointment:{}});
  assert.equal(result.ok,mode==='ok');
  assert.equal(sends,['ok','timeout','auditFailure'].includes(mode)?1:0);
  if(mode==='ok'){assert.deepEqual(log,['message','preview']);assert.deepEqual(claims,['sent']);}
  if(['timeout','auditFailure'].includes(mode))assert.deepEqual(claims,['uncertain']);
  if(mode==='stale')assert.deepEqual(claims,['failed']);
 }
 console.log('Transactional appointment transport OK; no AI state writer');
})().catch(err=>{console.error(err);process.exit(1);});
