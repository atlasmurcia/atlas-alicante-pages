const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const html=fs.readFileSync('index.html','utf8');
test('logout only revokes the current session',()=>{
 const line=html.split('\n').find(x=>x.includes('atlasLogout.onclick='));
 assert.match(line,/signOut\(\{scope:'local'\}\)/);
});
test('stale restoration cannot override a newer login',()=>{
 assert.ok(html.includes('if(attempt!==loginAttempt)return;\n  if(!profile'));
 assert.ok(html.includes('const attempt=loginAttempt;atlasRestoreRunning=true'));
});
test('profile errors never revoke sessions',()=>{
 const login=html.slice(html.indexOf('atlasLoginForm.onsubmit='),html.indexOf(' atlasLogout.onclick='));
 assert.ok(!login.includes('signOut('));
});
