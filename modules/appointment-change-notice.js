(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.atlasAppointmentChangeNotice=api})(typeof globalThis==='object'?globalThis:this,function(){
 'use strict';
 const CANCELLED='cancelled',operations=new Map(),rows=new Map(),sends=new Map();let asking=false;
 const copy=value=>JSON.parse(JSON.stringify(value));
 const patient=a=>String(a?.patientRemoteId||a?.patient_id||'');
 const excluded=a=>!a||['Cancelada','Realizada','En tratamiento','cancelled','completed','in_progress'].includes(a.status)||a.metadata?.historico===true||a.historico===true||['direct_sale','historical_sale'].includes(a.kind||a.metadata?.kind)||/^(koibox-sale-|atlas-direct-sale-)/.test(String(a.centralRef||''))||(a.services||[a.therapy]).some(s=>/^(avisos?$|llamada\b|seguimiento\b)/i.test(String(s||'')));
 function changed(before,after){return !!before?.centralId&&!!patient(before)&&!excluded(before)&&!excluded(after)&&before.date&&before.time&&after.date&&after.time&&(before.date!==after.date||before.time!==after.time)&&(!patient(after)||patient(before)===patient(after))}
 function operation(before,after){
  const key=JSON.stringify([before.centralId,before.centralUpdatedAt,patient(before),after.date,after.time,after.duration,after.endTime,after.status,after.services,after.resources,after.professional,after.therapists,after.notes]);
  if(!operations.has(key))operations.set(key,{request_id:crypto.randomUUID(),appointment_id:String(before.centralId),previous_date:before.date,previous_time:before.time,new_date:after.date,new_time:after.time});
  return operations.get(key);
 }
 function choose(before,after){
  if(!changed(before,after))return Promise.resolve(null);
  if(asking)return Promise.resolve(CANCELLED);asking=true;
  return new Promise(resolve=>{
   const dialog=document.createElement('dialog');dialog.setAttribute('aria-labelledby','atlasChangeNoticeTitle');dialog.style.cssText='max-width:min(560px,94vw);border:1px solid #b6dbe1;border-radius:16px;padding:24px;color:#26505e;background:#fff;box-shadow:0 20px 70px #15202344';
   dialog.innerHTML='<h2 id="atlasChangeNoticeTitle">¿Avisar del cambio de cita?</h2><p id="atlasChangeNoticeWhen"></p><p>El aviso se enviará solo después de guardar correctamente el cambio en la agenda.</p><div style="display:flex;gap:12px;flex-wrap:wrap"><button type="button" data-choice="silent">Guardar sin enviar WhatsApp</button><button type="button" class="primary" data-choice="send">Guardar y avisar al paciente por WhatsApp</button><button type="button" data-choice="cancel">Volver sin guardar</button></div>';
   dialog.querySelector('#atlasChangeNoticeWhen').textContent='Nueva cita: '+after.date.split('-').reverse().join('/')+' a las '+after.time;
   const active=document.activeElement,finish=value=>{asking=false;dialog.close();dialog.remove();active?.focus?.();resolve(value)};
   dialog.addEventListener('cancel',e=>{e.preventDefault();finish(CANCELLED)});
   dialog.querySelector('[data-choice="silent"]').onclick=()=>finish(null);
   dialog.querySelector('[data-choice="send"]').onclick=()=>finish(operation(before,after));
   dialog.querySelector('[data-choice="cancel"]').onclick=()=>finish(CANCELLED);
   document.body.appendChild(dialog);dialog.showModal();dialog.querySelector('[data-choice="silent"]').focus();
  });
 }
 function stage(op,row,previousStartsAt){
  if(!op)return row;
  if(!rows.has(op.request_id)){
   const staged=copy(row);staged.metadata={...staged.metadata,appointmentChangeNotice:{request_id:op.request_id,previous_starts_at:previousStartsAt,new_starts_at:staged.starts_at}};
   rows.set(op.request_id,staged);
  }
  return copy(rows.get(op.request_id));
 }
 function verify(op,row,saved){
  if(!saved?.id||String(saved.id)!==op.appointment_id||String(saved.patient_id)!==String(row.patient_id)||new Date(saved.starts_at).getTime()!==new Date(row.starts_at).getTime()||!saved.updated_at)throw Error('El servidor no ha confirmado la identidad y el nuevo horario de esta cita. No se enviará WhatsApp.');
 }
 function outcome(result){
  if(result?.status==='sent')return 'Cambio guardado en la agenda. WhatsApp enviado.';
  if(result?.status==='sending')return 'Cambio guardado en la agenda. El aviso de WhatsApp está en proceso; no se repetirá.';
  if(result?.status==='uncertain')return 'Cambio guardado en la agenda, pero no se ha podido confirmar el envío de WhatsApp. Revisa el historial antes de repetirlo; no se reenvía automáticamente para evitar duplicados.';
  return 'Cambio guardado en la agenda, pero WhatsApp no se ha podido enviar. '+(result?.error||'Revisa el estado de WhatsApp antes de contactar con el paciente.');
 }
 async function afterSaved(op,row,saved,request,report){
  verify(op,row,saved);
  if(!sends.has(op.request_id))sends.set(op.request_id,(async()=>{try{return await request('appointments:notifyChanged',{appointmentId:saved.id,requestId:op.request_id})}catch(error){return{status:'uncertain',error:error?.message}}})());
  const result=await sends.get(op.request_id);report(outcome(result));return result;
 }
 return{CANCELLED,changed,choose,stage,verify,afterSaved,outcome};
});
