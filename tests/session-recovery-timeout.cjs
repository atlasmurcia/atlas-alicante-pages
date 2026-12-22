const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('index.html', 'utf8');
function section(start, end) {
 const a=html.indexOf(start), b=html.indexOf(end,a);
 assert.ok(a>=0 && b>a);
 return html.slice(a,b);
}
test('session restore bounds getSession and preserves session on network failure', () => {
 const restore=section('async function restoreAtlasSession()', 'restoreAtlasSession();');
 assert.match(restore,/withLoginTimeout\(db\.auth\.getSession\(\),10000/);
 assert.match(restore,/atlasRetryRestore/);
 assert.match(restore,/atlasInvalidAuthError/);
});
test('profile reads abort on timeout and release the timer', async () => {
 const source=section('async function atlasRestSelect(', ' async function enter(');
 let aborted=false;
 const context={URLSearchParams,AbortController,setTimeout:(fn)=>setTimeout(fn,5),clearTimeout,
 ATLAS_SUPABASE_URL:'https://example.test',ATLAS_SUPABASE_KEY:'test',
 fetch:(_,options)=>new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>{aborted=true;reject(new Error('aborted'))}))};
 const read=vm.runInNewContext(source+';atlasRestSelect',context);
 await assert.rejects(read('profiles',{},'test'),/aborted/);
 assert.equal(aborted,true);
});
test('successful profile reads return data', async () => {
 const source=section('async function atlasRestSelect(', ' async function enter(');
 const read=vm.runInNewContext(source+';atlasRestSelect',{URLSearchParams,AbortController,setTimeout,clearTimeout,ATLAS_SUPABASE_URL:'https://example.test',ATLAS_SUPABASE_KEY:'test',fetch:async()=>({ok:true,json:async()=>[{id:1}]})});
 assert.equal((await read('profiles',{},'test'))[0].id,1);
});
