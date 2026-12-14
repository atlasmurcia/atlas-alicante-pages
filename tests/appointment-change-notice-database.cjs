const assert=require('node:assert/strict'),fs=require('node:fs');
const {PGlite}=require(process.env.PGLITE_PATH||'@electric-sql/pglite');
(async()=>{
 const db=new PGlite(),id='10000000-0000-0000-0000-000000000001',org='f91a73e3-1e93-43ab-a9bf-0f32c309d6b2',clinic='bb64ef32-ae0a-478f-bc30-bf6ce554567a',person='40000000-0000-0000-0000-000000000001',actor='50000000-0000-0000-0000-000000000001',request='60000000-0000-0000-0000-000000000001';
 await db.exec(`create role authenticated;create role anon;create role service_role;create schema auth;create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;create function public.has_clinic_permission(uuid,uuid,text) returns boolean language sql stable as $$select auth.uid() is not null and current_setting('test.permission',true)='yes'$$;create table patients(id uuid primary key);create table appointments(id uuid primary key,organization_id uuid,clinic_id uuid,patient_id uuid references patients(id),starts_at timestamptz,metadata jsonb default '{}',services jsonb default '[]',status text default 'pending',deleted_at timestamptz,updated_at timestamptz not null default now());create table leads(organization_id uuid,clinic_id uuid,patient_id uuid,phone text,metadata jsonb,deleted_at timestamptz);create table whatsapp_conversations(organization_id uuid,clinic_id uuid,contact_phone text,metadata jsonb);create function atlas_wa_phone(text) returns text language sql immutable as $$select regexp_replace($1,'[^0-9]','','g')$$;grant usage on schema public,auth to authenticated;grant select,update on appointments to authenticated;`);
 await db.exec(fs.readFileSync(__dirname+'/../server-proposals/appointment-change-whatsapp/database.sql','utf8'));
 await db.query('insert into patients values($1)',[person]);await db.query("insert into appointments(id,organization_id,clinic_id,patient_id,starts_at) values($1,$2,$3,$4,'2027-02-01T08:00Z')",[id,org,clinic,person]);await db.query("select set_config('test.uid',$1,false),set_config('test.permission','yes',false)",[actor]);
 const meta=(req=request,old='2027-02-01T08:00Z',next='2027-02-02T10:00Z')=>({appointmentChangeNotice:{request_id:req,previous_starts_at:old,new_starts_at:next}});
 const update=async(start,metadata)=>db.query('update appointments set starts_at=$1,metadata=$2 where id=$3',[start,JSON.stringify(metadata),id]);
 await update('2027-02-01T08:00Z',meta());assert.equal((await db.query('select * from appointment_change_notices')).rows.length,0);
 await update('2027-02-02T10:00Z',{});assert.equal((await db.query('select * from appointment_change_notices')).rows.length,0); // Save without notice.
 await update('2027-02-01T08:00Z',{});
 await db.exec('set role authenticated');await update('2027-02-02T10:00Z',meta());await assert.rejects(db.query('select * from appointment_change_notices'));await db.exec('reset role');
 let notices=(await db.query('select * from appointment_change_notices')).rows;assert.equal(notices.length,1);assert.equal(notices[0].status,'queued');assert.equal(notices[0].created_by,actor);
 await update('2027-02-02T10:00Z',meta());assert.equal((await db.query('select * from appointment_change_notices')).rows.length,1);
 // A forged previous slot cannot create an event and rolls the update back.
 await assert.rejects(update('2027-02-03T10:00Z',meta('60000000-0000-0000-0000-000000000002','2027-01-01T08:00Z','2027-02-03T10:00Z')));
 assert.equal((await db.query('select starts_at from appointments')).rows[0].starts_at.toISOString(),'2027-02-02T10:00:00.000Z');
 await db.query("select set_config('test.permission','no',false)");await assert.rejects(update('2027-02-03T10:00Z',meta('60000000-0000-0000-0000-000000000002','2027-02-02T10:00Z','2027-02-03T10:00Z')));await db.query("select set_config('test.permission','yes',false)");
 await db.exec('begin');await update('2027-02-03T10:00Z',meta('60000000-0000-0000-0000-000000000002','2027-02-02T10:00Z','2027-02-03T10:00Z'));await db.exec('rollback');assert.equal((await db.query('select * from appointment_change_notices')).rows.length,1);
 const claimed=await db.query("update appointment_change_notices set status='sending' where request_id=$1 and status='queued' returning id",[request]);assert.equal(claimed.rows.length,1);assert.equal((await db.query("update appointment_change_notices set status='sending' where request_id=$1 and status='queued' returning id",[request])).rows.length,0);
 // Reusing an operation ID for another changed slot is rejected atomically.
 await update('2027-02-01T08:00Z',{});await assert.rejects(update('2027-02-02T10:00Z',meta()));assert.equal((await db.query('select starts_at from appointments')).rows[0].starts_at.toISOString(),'2027-02-01T08:00:00.000Z');
 assert(notices[0].appointment_updated_at);
 await db.query('delete from appointments where id=$1',[id]);
 await db.query('delete from patients where id=$1',[person]);
 const retained=(await db.query('select appointment_id,patient_id,status from appointment_change_notices')).rows[0];
 assert.equal(retained.appointment_id,null);assert.equal(retained.patient_id,null);assert.equal(retained.status,'sending');
 console.log('appointment change database: atomic intent, no silent/new/no-time send, permissions, rollback, replay uniqueness and durable claim OK');await db.close();
})().catch(error=>{console.error(error);process.exit(1)});
