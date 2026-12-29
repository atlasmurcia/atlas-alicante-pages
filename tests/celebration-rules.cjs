const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const sql=fs.readFileSync(path.join(root,'server-proposals/objectives-celebrations-alicante/acceptance-recognition.sql'),'utf8');
const panel=fs.readFileSync(path.join(root,'modules/team-goals-panel.js'),'utf8');

assert.match(sql,/after insert or update of status on public\.budgets/);
assert.match(sql,/new\.status='accepted'/);
assert.match(sql,/b\.deleted_at is null and b\.status='accepted'/);
assert.doesNotMatch(sql,/public\.payments|payment_type|deposit|net_paid/);
assert.doesNotMatch(sql,/periodic_cash|1300|net_paid>=b\.total/);
assert.doesNotMatch(sql,/insert into public\.objective_notifications[\s\S]{0,300}'hourly_progress'/,'no se deben crear felicitaciones horarias');
assert.match(sql,/unnest\(array\[c\.evaluator_id,c\.presenter_id\]\)/,'el reconocimiento se dirige a valoración y presentación');
assert.match(panel,/Al aceptar el presupuesto/);
assert.doesNotMatch(sql,/v_budget\.first_name|v_budget\.last_name/,'la felicitación no debe revelar datos del paciente');
assert.match(panel,/find\(item=>\['goal_reached','personal_sale'\]\.includes\(item\.kind\)\)/,'solo los objetivos alcanzados abren la fiesta visual');

console.log('celebration rules: ok');
