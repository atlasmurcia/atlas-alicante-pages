export const TEXT='Hola, desde Fisiosport-EVENSO te informamos que tu cita se ha cambiado al [FECHA] a las [HORA]. ¡Te esperamos!';
const sameTime=(a,b)=>Number.isFinite(Date.parse(a))&&Date.parse(a)===Date.parse(b);
export function message(startsAt){
 const date=new Date(startsAt);if(!Number.isFinite(+date))throw Error('Horario no válido');
 const day=new Intl.DateTimeFormat('es-ES',{timeZone:'Europe/Madrid',day:'2-digit',month:'2-digit',year:'numeric'}).format(date);
 const hour=new Intl.DateTimeFormat('es-ES',{timeZone:'Europe/Madrid',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(date);
 return TEXT.replace('[FECHA]',day).replace('[HORA]',hour);
}
export function normalizePhone(value){let n=String(value||'').trim().replace(/[\s()+.-]/g,'');if(n.startsWith('00'))n=n.slice(2);if(/^[6789]\d{8}$/.test(n))n='34'+n;if(!/^[1-9]\d{7,14}$/.test(n))throw Error('El paciente no tiene un teléfono válido');return n}
const result=notice=>({status:notice.status,error:notice.error_message||undefined,providerMessageId:notice.provider_message_id||undefined});
export function createNotifier(deps){return async function notify(input){
 const notice=await deps.getIntent(input.requestId);
 if(!notice||notice.clinic_id!==input.clinicId||notice.appointment_id!==input.appointmentId)throw Error('El aviso no pertenece a esta cita o clínica');
 if(!await deps.authorize(notice))throw Error('Sin permiso para avisar al paciente');
 if(notice.status!=='queued')return result(notice);
 // Only one caller can change queued -> sending; every retry reads this same record.
 const claimed=await deps.claim(notice.id);
 if(!claimed)return result(await deps.getIntent(input.requestId));
 const finish=async(status,error,providerId)=>{
  try{await deps.finish(notice.id,status,error,providerId);return{status,error,providerMessageId:providerId}}
  catch{return{status:'uncertain',error:'El cambio está guardado, pero no se pudo confirmar el registro del envío. No lo repitas sin revisar el historial.'}}
 };
 let dispatched=false;
 try{
  const appointment=await deps.currentAppointment(notice);
  if(!appointment||appointment.patient_id!==notice.patient_id||appointment.clinic_id!==notice.clinic_id||appointment.organization_id!==notice.organization_id||appointment.deleted_at||['cancelled','completed','in_progress'].includes(appointment.status)||!sameTime(appointment.starts_at,notice.starts_at)||!notice.appointment_updated_at||appointment.updated_at!==notice.appointment_updated_at)throw Error('La cita se ha vuelto a modificar o ya no admite este aviso');
  if(sameTime(notice.previous_starts_at,notice.starts_at))throw Error('No ha cambiado el día ni la hora');
  const person=await deps.patient(notice);if(!person||person.deleted_at)throw Error('La ficha del paciente ya no está disponible');
  const phone=normalizePhone(person.phone);
  if(await deps.noContact(notice,phone))throw Error('Este contacto ha pedido que no le contactemos');
  const inbound=await deps.lastInbound(notice,phone),at=Date.parse(inbound?.sent_at||inbound?.created_at||'');
  if(!Number.isFinite(at)||at>deps.now()||deps.now()-at>=86400000)throw Error('WhatsApp requiere una plantilla de cambio aprobada fuera de la ventana de 24 horas. El cambio está guardado; no se ha enviado el aviso.');
  const text=message(notice.starts_at);
  const latest=await deps.currentAppointment(notice);
  if(!latest||latest.updated_at!==notice.appointment_updated_at||latest.deleted_at||latest.patient_id!==notice.patient_id)throw Error('La cita cambió antes del envío');
  dispatched=true;
  const sent=await deps.send({appointment:latest,clinicId:notice.clinic_id,to:phone,patientId:notice.patient_id,patientName:[person.first_name,person.last_name_1,person.last_name_2].filter(Boolean).join(' '),text});
  if(sent.ok===true&&sent.providerId)return finish('sent',null,sent.providerId);
  return finish(sent.definitiveFailure===true?'failed':'uncertain',sent.error||'No se pudo confirmar el envío de WhatsApp',null);
 }catch(error){return finish(dispatched?'uncertain':'failed',error?.message||'No se pudo enviar el aviso',null)}
}}
