const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const sql=fs.readFileSync(path.join(root,'server-proposals/objectives-celebrations-alicante/deposit-recognition.sql'),'utf8');
const panel=fs.readFileSync(path.join(root,'modules/team-goals-panel.js'),'utf8');

assert.match(sql,/pay\.payment_type='deposit' and pay\.amount=100 and pay\.status='completed'/,'solo cuenta la señal de reserva confirmada');
assert.match(sql,/pay\.deleted_at is null and pay\.cancelled_at is null/);
assert.doesNotMatch(sql,/net_paid|payment_type='full'|payment_type='partial'/);
assert.doesNotMatch(sql,/periodic_cash|1300|net_paid>=b\.total/);
assert.doesNotMatch(sql,/insert into public\.objective_notifications[\s\S]{0,300}'hourly_progress'/,'no se deben crear felicitaciones horarias');
assert.match(sql,/unnest\(array\[c\.evaluator_id,c\.presenter_id\]\)/,'el reconocimiento se dirige a valoración y presentación');
assert.match(panel,/Al registrar la señal de reserva de 100 € del presupuesto/);
assert.doesNotMatch(sql,/v_budget\.first_name|v_budget\.last_name/,'la felicitación no debe revelar datos del paciente');
assert.match(panel,/find\(item=>\['goal_reached','personal_sale'\]\.includes\(item\.kind\)\)/,'solo los objetivos alcanzados abren la fiesta visual');

console.log('celebration rules: ok');
