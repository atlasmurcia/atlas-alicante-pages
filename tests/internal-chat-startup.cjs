const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');

function fixture(source){
 const timers=new Map(),elements=new Map(),listeners=new Map(),calls=[];
 let now=0,nextId=0;
 function element(){
  const classes=new Set();
  return {hidden:true,disabled:false,value:'',textContent:'',innerHTML:'',dataset:{},style:{},
   classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x),toggle(x,on){on?classes.add(x):classes.delete(x)}},
   setAttribute(){},append(){},appendChild(){},addEventListener(){},focus(){},click(){this.onclick?.()}};
 }
 const document={title:'Synthetic ATLAS',hidden:false,
  getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id)},
  createElement:element,addEventListener(name,fn){listeners.set(name,fn)}};
 const sandbox={document,console,Date,Map,Set,Promise,Number,String,Math,
  setInterval(fn,ms){const id=++nextId;timers.set(id,{fn,ms,next:now+ms,repeat:true});return id},
  setTimeout(fn,ms){const id=++nextId;timers.set(id,{fn,ms,next:now+ms,repeat:false});return id},
  clearInterval:id=>timers.delete(id),clearTimeout:id=>timers.delete(id),
  requestAnimationFrame:fn=>fn(),
  localStorage:{getItem:()=>null,setItem(){}},
  addEventListener(name,fn){listeners.set(name,fn)}};
 sandbox.window=sandbox;
 function client(){
  return {auth:{getSession:async()=>({data:{session:{}}})},
   rpc:async(name)=>{calls.push(name);return {data:[],error:null}},
   from(){const query={select(){return query},eq(){return query},or(){return query},gte(){return query},order(){return query},limit(){return query},
    then(resolve,reject){return Promise.resolve({data:[],error:null}).then(resolve,reject)}};return query}};
 }
 vm.runInNewContext(source,sandbox,{filename:'internal-chat-v210.js'});
 return {sandbox,calls,elements,timers,
  readyContext(){sandbox.ATLAS_CENTRAL_CONTEXT={userId:'synthetic-user',organizationId:'synthetic-org',clinicId:'synthetic-clinic',profileName:'Persona de prueba',role:'reception'}},
  readyClient(){sandbox.ATLAS_CENTRAL_DB=client()},
  async tick(ms){
   const end=now+ms;
   while(true){
    const due=[...timers].filter(([,t])=>t.next<=end).sort((a,b)=>a[1].next-b[1].next)[0];
    if(!due)break;
    const [id,timer]=due;now=timer.next;
    if(timer.repeat)timer.next+=timer.ms;else timers.delete(id);
    timer.fn();
    for(let i=0;i<20;i++)await Promise.resolve();
   }
   now=end;
  },
  launcher(){return document.getElementById('atlasInternalChatLauncher')},
  pollCount(){return [...timers.values()].filter(t=>t.repeat&&t.ms===30000).length},
  bootCount(){return [...timers.values()].filter(t=>t.repeat&&t.ms===400).length}};
}
async function run(source=fs.readFileSync(path.join(__dirname,'../shell/internal-chat-v210.js'),'utf8')){
 const slow=fixture(source);
 await slow.tick(60000);
 assert.equal(slow.launcher().hidden,true,'The launcher waits for a valid session');
 slow.readyContext();slow.readyClient();await slow.tick(400);
 assert.equal(slow.launcher().hidden,false,'Chat must appear after a login taking more than 30 seconds');
 assert.equal(slow.bootCount(),0,'Stop waiting once both dependencies are ready');
 assert.equal(slow.pollCount(),1,'One message refresh loop');
 assert.equal(slow.calls.filter(x=>x==='atlas_chat_directory').length,1);
 await slow.tick(120000);
 assert.equal(slow.pollCount(),1,'Repeated ticks must not duplicate startup');
 slow.launcher().click();
 assert.equal(slow.elements.get('atlasInternalChatPanel').classList.contains('on'),true,'Reception can open the chat');
 slow.elements.get('atlasInternalChatClose').click();
 assert.equal(slow.elements.get('atlasInternalChatPanel').classList.contains('on'),false);

 const delayedClient=fixture(source);delayedClient.readyContext();
 await delayedClient.tick(1000);
 assert.equal(delayedClient.launcher().hidden,true);
 delayedClient.readyClient();await delayedClient.tick(400);
 assert.equal(delayedClient.launcher().hidden,false,'Context arriving before the DB must not stop startup permanently');

 const delayedContext=fixture(source);delayedContext.readyClient();
 await delayedContext.tick(45000);delayedContext.readyContext();await delayedContext.tick(400);
 assert.equal(delayedContext.launcher().hidden,false,'Client arriving before a slow context must also work');

 const fast=fixture(source);fast.readyContext();fast.readyClient();await fast.tick(400);
 assert.equal(fast.launcher().hidden,false,'Normal startup continues to work');
 assert.equal(fast.pollCount(),1);
 assert.equal(fast.elements.get('atlasInternalChatHistory').hidden,true,'Reception does not receive administrator history access');
 console.log('PASS: slow login, delayed DB, delayed context, normal startup, single initialization, reception opens/closes chat and administrator history stays restricted.');
}
module.exports={run};
if(require.main===module)run().catch(error=>{console.error(error);process.exitCode=1});
