const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
// Requires @electric-sql/pglite; creates only an in-memory synthetic database.
async function run(PGlite){
 const db=new PGlite();await db.waitReady;
 try{
  await db.exec(`create table public.appointments(id int primary key,organization_id uuid not null,clinic_id uuid not null,updated_at timestamptz not null,deleted_at timestamptz);
  insert into public.appointments select n,'00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',timestamptz '2026-01-01'+n*interval '1 minute',case when n%7=0 then timestamptz '2026-12-22' else null end from generate_series(1,14000) n;
  create index appointments_org_clinic_updated_at_idx on public.appointments(organization_id,clinic_id,updated_at desc) where deleted_at is null;
  analyze public.appointments;`);
  const query="select updated_at from public.appointments where organization_id='00000000-0000-0000-0000-000000000001' and clinic_id='00000000-0000-0000-0000-000000000002' order by updated_at desc limit 1";
  const before=JSON.stringify((await db.query('explain (format json) '+query)).rows);
  assert(before.includes('Sort'));assert(!before.includes('appointments_org_clinic_updated_at_idx'));
  const sql=fs.readFileSync(path.join(__dirname,'../server-proposals/agenda-revision-index.sql'),'utf8');
  assert(sql.includes('CREATE INDEX IF NOT EXISTS'));
  assert(sql.includes("lock_timeout = '1s'"));
  assert(sql.includes("statement_timeout = '15s'"));
  await db.exec(sql);await db.exec(sql);
  const after=JSON.stringify((await db.query('explain (format json) '+query)).rows);
  assert(after.includes('appointments_org_clinic_revision_all_idx'));assert(!after.includes('"Node Type":"Sort"'));
  const validity=await db.query("select indisvalid from pg_index i join pg_class c on c.oid=i.indexrelid where c.relname='appointments_org_clinic_revision_all_idx'");
  assert.equal(validity.rows[0].indisvalid,true);
  const newest=await db.query(query),latestDeleted=await db.query(query.replace('where organization_id',"where deleted_at is not null and organization_id"));
  assert.equal(new Date(newest.rows[0].updated_at).getTime(),new Date(latestDeleted.rows[0].updated_at).getTime());
  assert.equal((await db.query('select count(*)::int as n from appointments')).rows[0].n,14000);
  return 'Index check passed: 14,000 synthetic rows; exact guarded SQL is idempotent, replaces scan/sort and still detects deletions.';
 }finally{await db.close();}
}
module.exports=run;
if(require.main===module)run(require('@electric-sql/pglite').PGlite).then(console.log).catch(error=>{console.error(error);process.exitCode=1;});
