const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const fn = source.slice(source.indexOf(' async function createNumberedPatient(payload){'), source.indexOf(' async function loadPatientDirectory'));
const conflict = {code:'23505',message:'duplicate key value violates unique constraint "patients_organization_id_patient_number_key"'};
function session(occupied, visibleMax, otherError, clock=Date, onConflict=()=>{}) {
 const attempts=[];
 const context={organizationId:'synthetic-org',clinicId:'synthetic-clinic'};
 const db={from(table){
  assert.equal(table,'patients');
  const query={eq(key,value){assert.equal(key,'organization_id');assert.equal(value,context.organizationId);return this},order(){return this},limit(){return this},async maybeSingle(){return {data:{patient_number:visibleMax},error:null}}};
  return {
   select(){return query},
   insert(payload){attempts.push(payload.patient_number);assert.equal(payload.first_name,'synthetic');assert.equal(payload.clinic_id,context.clinicId);
    return {select(){return {async single(){
     if(otherError)return {data:null,error:otherError};
     if(occupied.has(payload.patient_number)){onConflict();return {data:null,error:conflict}}
     occupied.add(payload.patient_number);return {data:{...payload,id:'synthetic-'+payload.patient_number},error:null};
    }}}}
   }
  };
 }};
 const sandbox={db,context,Date:clock,normalizePatientNameFields:p=>({...p,first_name:p.first_name.toLowerCase()})};
 const create=vm.runInNewContext(fn+'\ncreateNumberedPatient',sandbox);
 return {attempts,create:()=>create({first_name:'SYNTHETIC',clinic_id:context.clinicId,organization_id:context.organizationId}),change:()=>{sandbox.context={...context}}};
}
(async()=>{
 let occupied=new Set([100,101]);let a=session(occupied,100);
 let result=await a.create();assert.equal(result.data.patient_number,102);assert.deepEqual(a.attempts,[101,102]);
 occupied=new Set([100,101]);const sessions=Array.from({length:5},()=>session(occupied,100));
 const results=await Promise.all(sessions.map(s=>s.create()));
 assert.deepEqual(results.map(r=>r.data.patient_number).sort((a,b)=>a-b),[102,103,104,105,106]);
 assert.equal(occupied.size,7);
 for(const error of [{code:'23505',message:'duplicate key violates patients_dni_key'},{code:'42501',message:'RLS'},{message:'network error'}]){
  a=session(new Set(),100,error);result=await a.create();assert.equal(result.error,error);assert.deepEqual(a.attempts,[101]);
 }
 a=session(new Set(Array.from({length:12},(_,i)=>101+i)),100);
 result=await a.create();assert.equal(result.error.code,'ATLAS_NUMBER_BUSY');assert.equal(a.attempts.length,12);assert.equal(new Set(a.attempts).size,12);
 let now=0;a=session(new Set([101,102]),100,undefined,{now:()=>now},()=>{now=21000});
 result=await a.create();assert.equal(result.error.code,'ATLAS_NUMBER_BUSY');assert.deepEqual(a.attempts,[101]);
 let b;b=session(new Set([101]),100,undefined,Date,()=>b.change());
 result=await b.create();assert.equal(result.error.code,'ATLAS_CONTEXT_CHANGED');assert.deepEqual(b.attempts,[101]);
 console.log('Patient numbering: all synthetic regression tests passed');
})().catch(error=>{console.error(error);process.exitCode=1});
