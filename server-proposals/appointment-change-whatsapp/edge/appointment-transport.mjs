// Transactional appointment notices only. No human-takeover or AI state writes.
const fail=(error)=>({ok:false,definitiveFailure:true,error});
export function createAppointmentTransport(d){
 return async function deliver(body){
  let claimId=null, providerId=null;
  try{
   const connection=await d.connection(body.clinicId);
   if(!connection?.phone_number_id||!d.hasProvider())return fail('WhatsApp no está configurado');
   const conversation=await d.conversation(body.clinicId,body.to);
   if(!conversation)return fail('No existe una conversación recibida');
   if(conversation.patient_id&&conversation.patient_id!==body.patientId)return fail('La conversación está asociada a otra ficha');
   const inbound=await d.inbound(conversation.id);
   if(!inbound?.id)return fail('Fuera de la ventana de 24 horas; hace falta una plantilla aprobada');
   const digest=await d.digest(inbound.id+':'+body.text);
   try{claimId=await d.reserve(body.clinicId,body.to,digest,inbound.id);}
   catch{return fail('No se pudo reservar el envío: revisa la ventana, el contacto y el historial antes de repetirlo');}
   if(!claimId)return fail('No se pudo confirmar la reserva del envío');
   if(!await d.current(body.appointment)){
    await d.closeClaim(claimId,'failed',null);
    return fail('La cita cambió antes del envío');
   }
   const result=await d.sendText(connection.phone_number_id,body.to,body.text);
   if(!result.ok){
    await d.closeClaim(claimId,result.definitiveFailure?'failed':'uncertain',null);
    return {ok:false,definitiveFailure:result.definitiveFailure,error:'No se confirmó el aviso de WhatsApp'};
   }
   providerId=result.providerId;
   if(!providerId)throw Error('Identificador del proveedor no disponible');
   const messageId=await d.logMessage({body,conversationId:conversation.id,providerId});
   await d.logPreview({body,conversationId:conversation.id});
   await d.closeClaim(claimId,'sent',messageId);
   return {ok:true,providerId};
  }catch{
   if(claimId){try{await d.closeClaim(claimId,'uncertain',null)}catch{}}
   return {ok:false,definitiveFailure:!claimId,error:claimId?'No se pudo confirmar el envío y su registro. No lo repitas sin revisar el historial.':'No se pudo preparar el aviso.'};
  }
 };
}
