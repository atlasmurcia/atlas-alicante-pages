// Synthetic fixtures only. No Supabase, storage or clinic connection is used.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const shell=fs.readFileSync('index.html','utf8'),ficha=fs.readFileSync('modules/ficha.html','utf8');
const AsyncFunction=Object.getPrototypeOf(async()=>{}).constructor;
const start=shell.indexOf("else if(m.action==='documents:list')"),end=shell.indexOf("else if(m.action==='clinical:list')",start);
const bridge=new AsyncFunction('db','context','m','addSignedUrls','uploadPrivate','safePart',`let result;if(false){}${shell.slice(start,end)}return result;`);
const actor={userId:'actor-test',profileName:'Gestión de prueba',organizationId:'org-test',clinicId:'clinic-test',permissions:{documents_write:true}};
const fixture=()=>({id:'doc-test',organization_id:'org-test',clinic_id:'clinic-test',patient_id:'patient-test',client_ref:'document-patient-test-101',category:'clinical',document_type:'Informe médico',metadata:{professional:'Profesional de prueba'},updated_at:'2026-01-01T10:00:00Z',deleted_at:null,storage_path:'synthetic/report.pdf'});
async function server(action,payload,rows=[fixture()],context=actor,conflict=false){
 let writes=0,signs=[];const db={from(table){assert.equal(table,'documents');let operation='read',patch=null,filters=[];
 const q={select(){return q},eq(k,v){filters.push(r=>r[k]===v);return q},is(k,v){filters.push(r=>r[k]===v);return q},order(){return q},update(v){operation='update';patch=v;return q},maybeSingle(){return finish(true)},single(){return finish(true)},then(resolve,reject){return finish(false).then(resolve,reject)}};
 async function finish(single){const found=rows.filter(r=>filters.every(fn=>fn(r)));if(operation==='update'){if(conflict)return{data:null,error:{message:'Concurrent change'}};for(const row of found)Object.assign(row,patch);writes+=found.length}return{data:single?(found[0]||null):found,error:operation==='update'&&!found.length?{message:'Not found'}:null}}
 return q}};
 const result=await bridge(db,context,{action,payload},async active=>{signs=active.map(r=>r.id);return active},()=>{throw Error('Storage must not be deleted or uploaded in delete tests')},x=>x);
 return{result,rows,writes,signs};
}
const payload={id:'doc-test',patientId:'patient-test'};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function client(rows,options={}){
 const listeners=[],requests=[],alerts=[],cells={},record={documents:rows,consents:[],diagnosticTests:[]};let hold=null,writes=0,permission=options.permission!==false;
 function cell(){return{children:[],appendChild(b){this.children.push(b)},querySelector(selector){return this.children.find(b=>selector==='[data-central-download]'?b.dataset.centralDownload:b.dataset.documentDelete)||null}}}
 function render(){for(const [kind,target]of[['administrative','administrativeDocuments'],['clinical','clinicalDocuments']]){cells[target]=[{},...ctx.patientRecord.documents.filter(r=>r.kind===kind).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).map(()=>({lastElementChild:cell()}))]}}
 const window={renderPatientDocuments:render,renderDiagnosticTests(){},addEventListener(type,fn){if(type==='message')listeners.push(fn)}};
 const ctx=vm.createContext({window,patientRecord:record,currentBudgetPatientCode:'SYNTHETIC',document:{querySelectorAll(selector){return cells[selector.slice(1).split(' ')[0]]||[]},createElement(){return{dataset:{},style:{},setAttribute(){}}}},writePatientRecord(){writes++},renderConsentList(){},renderDiagnosticTests(){},alert:text=>alerts.push(text),confirm:()=>options.confirm!==false,console,Date,Map,Set,Promise,JSON,Number,String,Array,FileReader:function(){},setTimeout(fn,ms){if(ms<1000){queueMicrotask(fn);return 0}return setTimeout(fn,ms)},clearTimeout,
 parent:{postMessage(msg){if(msg.type!=='atlas:central-db-request')return;requests.push(msg);if(msg.action==='documents:delete'&&options.hold){hold=()=>reply(msg);return}queueMicrotask(()=>reply(msg))}}});
 function reply(msg){const action=msg.action;let data;if(action==='consents:list')data=[];else if(action==='documents:list')data=options.remoteRows||[];else if(action==='documents:upsert')data={id:'central-local-test'};else if(action==='documents:delete')data={id:msg.payload.id,deleted_at:'2026-02-01T10:00:00Z'};else throw Error('Unexpected request '+action);for(const fn of listeners)fn({data:{type:'atlas:central-db-response',requestId:msg.requestId,ok:!options.fail||action!=='documents:delete',data,error:'Synthetic failure'}})}
 Object.assign(ctx,window);ctx.window=ctx;ctx.ensureConsents=()=>ctx.patientRecord.consents;
 const script=ficha.match(/<script id="atlas-central-consents-documents-v23">([\s\S]*?)<\/script>/)[1];vm.runInContext(script,ctx);
 const send=data=>listeners.forEach(fn=>fn({data}));
 send({type:'atlas:load-patient',patient:{remoteId:'patient-test'}});send({type:'atlas:central-ready',permissions:{documents_write:permission}});
 return{ctx,window:ctx,requests,alerts,cells,record,send,release:()=>hold?.(),writes:()=>writes};
}
const local=()=>({id:101,kind:'clinical',centralId:'doc-test',centralRef:'document-patient-test-101',title:'Informe sintético',fileName:'prueba.pdf',centralUrl:'https://example.invalid/synthetic.pdf',createdAt:'2026-01-01T10:00:00Z'});
const remote=()=>({...fixture(),title:'Informe sintético',original_filename:'prueba.pdf',storage_path_url:'https://example.invalid/synthetic.pdf',created_at:'2026-01-01T10:00:00Z',metadata:{local_id:'101'}});
(async()=>{
 let r=await server('documents:delete',payload);assert.equal(r.writes,1);assert(r.rows[0].deleted_at);assert.equal(r.rows[0].metadata.deletion.by_user_id,'actor-test');assert.equal(r.rows[0].metadata.professional,'Profesional de prueba');assert.equal(r.rows[0].storage_path,'synthetic/report.pdf');
 r=await server('documents:delete',payload,r.rows);assert.equal(r.writes,0);
 await assert.rejects(server('documents:delete',payload,[fixture()],{...actor,permissions:{}}),/permiso/);
 await assert.rejects(server('documents:delete',{...payload,patientId:'other-patient'}),/ficha/);
 await assert.rejects(server('documents:delete',payload,[{...fixture(),clinic_id:'other-clinic'}]),/ficha/);
 for(const row of [{...fixture(),category:'diagnostic'},{...fixture(),client_ref:'atlas-patient-photo'}])await assert.rejects(server('documents:delete',payload,[row]),/eliminable/);
 r=await server('documents:delete',payload,[fixture()],actor,true);assert(r.result.error);assert.equal(r.rows[0].deleted_at,null);
 const gone={...fixture(),deleted_at:'2026-01-02T10:00:00Z'};r=await server('documents:list',{patientId:'patient-test',includeDeleted:true},[gone,{...fixture(),id:'active-test',client_ref:'active-test'}]);assert.deepEqual(r.signs,['active-test']);assert.deepEqual(Object.keys(r.result.data[1]).sort(),['id','client_ref','category','deleted_at'].sort());
 r=await server('documents:list',{patientId:'patient-test'},[gone]);assert.equal(r.result.data.length,0);
 await assert.rejects(server('documents:upsert',{patientId:'patient-test',clientRef:gone.client_ref},[gone]),/eliminado/);
 let c=client([local()],{remoteRows:[remote()]});await tick();await tick();let button=c.cells.clinicalDocuments[1].lastElementChild.children.find(b=>b.dataset.documentDelete);assert(button);assert.equal(button.textContent,'Eliminar');await button.onclick();assert.equal(c.ctx.patientRecord.documents.length,0);assert.equal(c.requests.filter(x=>x.action==='documents:delete').length,1);
 c=client([local()],{remoteRows:[remote()],confirm:false});await tick();await c.window.deletePatientDocument(101);assert.equal(c.ctx.patientRecord.documents.length,1);assert(!c.requests.some(x=>x.action==='documents:delete'));
 c=client([local()],{remoteRows:[remote()],fail:true});await tick();await c.window.deletePatientDocument(101);assert.equal(c.ctx.patientRecord.documents.length,1);assert(c.alerts.some(x=>x.includes('Synthetic failure')));
 c=client([local()],{remoteRows:[remote()],hold:true});await tick();const deletion=c.window.deletePatientDocument(101);await tick();await c.window.deletePatientDocument(101);assert.equal(c.requests.filter(x=>x.action==='documents:delete').length,1);assert(c.cells.clinicalDocuments[1].lastElementChild.children.some(b=>b.dataset.documentDelete&&b.disabled));c.ctx.patientRecord={documents:[{id:999,kind:'clinical',title:'Otra ficha',createdAt:'2026-02-01'}],consents:[],diagnosticTests:[]};c.release();await deletion;assert.equal(c.ctx.patientRecord.documents[0].id,999);
 c=client([local()],{remoteRows:[{...remote(),deleted_at:'2026-02-01T10:00:00Z'}]});await tick();await tick();assert.equal(c.ctx.patientRecord.documents.length,0);assert(!c.requests.some(x=>x.action==='documents:upsert'));
 c=client([local()],{remoteRows:[remote()],permission:false});await tick();assert(!c.cells.clinicalDocuments[1].lastElementChild.children.some(b=>b.dataset.documentDelete));await c.window.deletePatientDocument(101);assert(!c.requests.some(x=>x.action==='documents:delete'));
 c=client([{...local(),centralId:undefined}],{remoteRows:[]});await tick();await tick();await c.window.deletePatientDocument(101);assert.equal(c.ctx.patientRecord.documents.length,0);assert(c.requests.some(x=>x.action==='documents:delete'&&x.payload.id==='central-local-test'));
 console.log('PASS: document deletion, confirmation, permissions, patient/clinic scope, audit, storage retention, idempotency, concurrent change, stale upsert, tombstones, UI removal, error retention, double click, patient switch and local upload.');
})().catch(error=>{console.error(error);process.exitCode=1});
