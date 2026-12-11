// Synthetic-only regression: the initial course completes each MBST card in order.
const assert=require('node:assert/strict');
const kit=require('./planning-all-professionals.cjs');
const aftercare=require('../modules/aftercare-planning.js');
const service='MBST OSTEOSPIN Artrosis',c=kit.fixture();
c.window.atlasAftercare=aftercare;
function assertCardOrder(lines,firstKey,secondKey){const result=kit.makePlan(lines,{mbstWeekly:3,mbstDaily:1,aftercare:{followups:false,reactivation:false}},c);assert.deepEqual(result.errors,[]);const first=result.rows.filter(row=>row.aftercareCardKey===firstKey),second=result.rows.filter(row=>row.aftercareCardKey===secondKey);assert.equal(first.length,9);assert.equal(second.length,9);assert(first.every(row=>row.aftercareCardNumber===1));assert(second.every(row=>row.aftercareCardNumber===2));assert(first.map(row=>row.date).sort().at(-1)<second.map(row=>row.date).sort()[0]);}
assertCardOrder([[service,18]],'card-0-0','card-0-1');
assertCardOrder([[service,9],['MBST OSTEOSPIN Disco',9]],'card-0-0','card-1-0');
console.log('PASS '+kit.clinic+': nine initial sessions of card 1 precede card 2 for repeated or separate budget lines');
