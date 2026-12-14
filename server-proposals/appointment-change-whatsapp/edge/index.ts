// Candidate adapter. Reuses the deployed whatsapp-send transport; never sends directly to Meta.
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.120.0';
import {createNotifier} from './notify.mjs';
const cors={'access-control-allow-origin':'*','access-control-allow-headers':'authorization, apikey, x-client-info, content-type','content-type':'application/json'};
const response=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:cors});
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
 if(req.method!=='POST')return response(405,{error:'Método no permitido'});
 const url=Deno.env.get('SUPABASE_URL')!,anon=Deno.env.get('SUPABASE_ANON_KEY')!,service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,auth=req.headers.get('authorization')||'';
 const userDb=createClient(url,anon,{global:{headers:{Authorization:auth}},auth:{persistSession:false}}),admin=createClient(url,service,{auth:{persistSession:false}});
 const user=await userDb.auth.getUser();if(user.error||!user.data.user)return response(401,{error:'Sesión no válida'});
 const read=async(query:any)=>{const r=await query;if(r.error)throw r.error;return r.data};
 try{
  const input=await req.json();if(!input||![input.clinicId,input.appointmentId,input.requestId].every(uuid))return response(400,{error:'Falta la identificación de la cita y del aviso'});
  const notify=createNotifier({
   now:()=>Date.now(),
   getIntent:(id:string)=>read(admin.from('appointment_change_notices').select('*').eq('request_id',id).maybeSingle()),
   authorize:async(n:any)=>{if(n.created_by!==user.data.user!.id||n.organization_id!=='f91a73e3-1e93-43ab-a9bf-0f32c309d6b2'||n.clinic_id!=='bb64ef32-ae0a-478f-bc30-bf6ce554567a')return false;for(const permission of ['agenda_write','patients_write']){const r=await userDb.rpc('has_clinic_permission',{target_org:n.organization_id,target_clinic:n.clinic_id,permission_name:permission});if(r.error||r.data!==true)return false}return true},
   claim:(id:string)=>read(admin.from('appointment_change_notices').update({status:'sending',updated_at:new Date().toISOString()}).eq('id',id).eq('status','queued').select('id').maybeSingle()),
   finish:async(id:string,status:string,error:string|null,provider:string|null)=>{const row=await read(admin.from('appointment_change_notices').update({status,error_message:error||null,provider_message_id:provider||null,updated_at:new Date().toISOString()}).eq('id',id).eq('status','sending').select('id').single());if(!row)throw Error('No se pudo registrar el resultado')},
   currentAppointment:(n:any)=>read(admin.from('appointments').select('id,organization_id,clinic_id,patient_id,starts_at,status,deleted_at,updated_at').eq('id',n.appointment_id).eq('organization_id',n.organization_id).eq('clinic_id',n.clinic_id).maybeSingle()),
   patient:(n:any)=>read(admin.from('patients').select('id,phone,first_name,last_name_1,last_name_2,deleted_at').eq('id',n.patient_id).eq('organization_id',n.organization_id).eq('clinic_id',n.clinic_id).maybeSingle()),
   noContact:async(n:any,phone:string)=>!await read(admin.rpc('atlas_appointment_notice_contact_allowed',{target_org:n.organization_id,target_clinic:n.clinic_id,target_patient:n.patient_id,target_phone:phone})),
   lastInbound:async(n:any,phone:string)=>{const conversation=await read(admin.from('whatsapp_conversations').select('id').eq('organization_id',n.organization_id).eq('clinic_id',n.clinic_id).eq('contact_phone',phone).maybeSingle());return conversation?read(admin.from('whatsapp_messages').select('created_at,sent_at').eq('conversation_id',conversation.id).eq('direction','inbound').order('created_at',{ascending:false}).limit(1).maybeSingle()):null},
   send:async(body:any)=>{const r=await fetch(url+'/functions/v1/whatsapp-send',{method:'POST',headers:{Authorization:auth,apikey:anon,'content-type':'application/json'},body:JSON.stringify(body)});let data:any={};try{data=await r.json()}catch{}return{ok:r.ok&&data.ok===true,providerId:data.message?.provider_message_id||null,definitiveFailure:r.status>=400&&r.status<500,error:data.error||(!r.ok?'WhatsApp no aceptó el mensaje':undefined)}}
  });
  return response(200,await notify(input));
 }catch(error){return response(409,{error:'No se pudo consultar o confirmar el aviso de cambio'});}
});
