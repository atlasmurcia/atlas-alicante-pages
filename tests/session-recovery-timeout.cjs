const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
const source=html.slice(html.indexOf('async function atlasLoginContext('),html.indexOf(' async function enter(session)'));
function reader(fetch,set=setTimeout){return vm.runInNewContext(source+';atlasLoginContext',{fetch,AbortController,setTimeout:set,clearTimeout,ATLAS_SUPABASE_URL:'https://example.test',ATLAS_SUPABASE_KEY:'test'})}
test('profile request is bounded',async()=>{
 const read=reader((url,options)=>new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new Error('aborted')))),fn=>setTimeout(fn,5));
 await assert.rejects(read('test'),/aborted/);
});
test('authenticated context uses a single read-only RPC',async()=>{
 let request;const read=reader(async(url,options)=>{request={url,options};return {ok:true,json:async()=>({profile:{full_name:'Test'},membership:{role:'reception'},clinic:{name:'Alicante'}})}});
 const result=await read('test');assert.equal(result.membership.role,'reception');assert.equal(request.options.method,'POST');assert.ok(request.url.endsWith('/rpc/atlas_alicante_login_context_v1'));assert.equal(request.options.headers.Authorization,'Bearer test');
});
test('server errors do not grant access',async()=>{
 await assert.rejects(reader(async()=>({ok:false,status:403}))('test'),/403/);
});
