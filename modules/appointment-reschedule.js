(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.atlasAppointmentReschedule=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b),time=value=>new Date(value).getTime();
 function verify(result,current,wanted){
  const original=result?.original,saved=result?.appointment,sourceId=current.centralId;
  if(!sourceId||!original?.id||String(original.id)!==String(sourceId)||original.status!=='cancelled'||original.deleted_at||!saved?.id||saved.id===original.id||saved.status!=='pending'||saved.deleted_at||saved.cancelled_at||saved.cancellation_reason)
   throw new Error('El servidor no ha confirmado la cancelación original y una única cita nueva pendiente. Conserva el formulario y reintenta.');
  if(String(saved.patient_id)!==String(original.patient_id)||String(saved.patient_id)!==String(wanted.patient_id)||saved.client_ref!=='reschedule:'+sourceId||saved.metadata?.reprogrammedFrom?.id!==sourceId||time(saved.starts_at)!==time(wanted.starts_at)||time(saved.ends_at)!==time(wanted.ends_at)||!saved.updated_at||saved.forced||saved.metadata?.planConflict===true)
   throw new Error('El servidor no ha confirmado la fecha, la hora o la identidad de la reprogramación. Actualiza la ficha antes de continuar.');
  for(const field of ['services','resources','professionals','notes'])if(!equal(['resources','professionals'].includes(field)?[...new Set(saved[field]||[])].sort():saved[field],['resources','professionals'].includes(field)?[...new Set(original[field]||[])].sort():original[field]))throw new Error('La reprogramación no conserva la información original. Revisa la ficha antes de continuar.');
  if(time(saved.ends_at)-time(saved.starts_at)!==time(original.ends_at)-time(original.starts_at))throw new Error('La reprogramación no conserva la duración original.');
  return saved;
 }
 return {verify};
});
