const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(process.env.ATLAS_AGENDA_SOURCE||path.join(__dirname,'../modules/agenda.html'),'utf8');
function definition(name){const start=source.indexOf('function '+name+'(');assert(start>=0,name);const end=source.indexOf('\n}',start);assert(end>=0,name);return source.slice(start,end+2);}
const normal=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
const cal={style:{},innerHTML:'',querySelectorAll:()=>[]};
const elements={cal,dateLabel:{},view:{value:'professional'},patientFilter:{hidden:true,value:''},statusFilter:{value:''}};
const c=vm.createContext({
 normalizeSearch:normal,therapyProfessionalDurations:{'Seguimiento readaptación':30},therapiesWithoutProfessional:new Set(),
 document:{getElementById:id=>elements[id]},resources:['Profesional de prueba','Seguimientos'],
 professionals:['Profesional de prueba'],specialColumns:['Seguimientos'],equipment:[],
 window:{},currentDate:'2027-01-13',lastRenderedAgendaDate:'',simulation:[],appointments:[],
 schedules:{},agendaBlocks:[],AGENDA_FEATURES:{},dateLabel:()=>'',timeStr:n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0'),
 mins:t=>Number(t.split(':')[0])*60+Number(t.split(':')[1]),
 professionalIntervalsForDate:()=>[[480,1320]],appointmentStartSlot:a=>Math.floor((Number(a.time.split(':')[0])*60+Number(a.time.split(':')[1]))/15)*15,
 appointmentTherapists:a=>[...new Set([...Object.values(a.therapists||{}),a.professional].filter(Boolean))],
 effectiveStatus:a=>a.status,intervalsOverlap:()=>false,blockAppliesOnDate:()=>false,
 professionalHoldHtml:a=>'<div class="appt">'+a.id+'</div>',apptHtml:a=>'<div class="appt">'+a.id+'</div>',
 ensureCalendarDelegation:()=>{},renderCurrentTimeLine:()=>{},updateStats:()=>{},refreshWaitingRoom:()=>{},refreshWaitlist:()=>{}
});
vm.runInContext(['atlasIsNonClinicalContactAppointment','professionalDuration','render'].map(definition).join('\n'),c);
for(const service of ['Seguimiento presencial','Seguimiento readaptación']){
 const a={id:'synthetic-review',therapy:service,services:[service],professional:'Profesional de prueba',therapists:{[service]:'Profesional de prueba'},resource:'Profesional de prueba',resources:['Profesional de prueba'],duration:30,date:c.currentDate,time:'10:15',status:'Pendiente',professional_minutes:0};
 assert.equal(c.atlasIsNonClinicalContactAppointment(a),false,service+' is clinical');
 assert.equal(c.professionalDuration(a),30,service+' reserves 30 minutes even when old metadata says zero');
 c.appointments=[a];c.render();assert(cal.innerHTML.includes('synthetic-review'),service+' is rendered in professional column');
 assert.equal(c.atlasIsNonClinicalContactAppointment({...a,services:[service,'Aviso']}),false,'clinical visit cannot be downgraded by a notice');
}
for(const service of ['Aviso','Avisos','Llamada seguimiento · 15 días','Seguimiento fisioterapia']){
 const a={id:'synthetic-call',therapy:service,services:[service],resources:['Seguimientos'],duration:15,date:c.currentDate,time:'10:15',status:'Pendiente'};
 assert.equal(c.atlasIsNonClinicalContactAppointment(a),true,service+' remains nonclinical');
 assert.equal(c.professionalDuration(a),0);
 c.appointments=[a];c.render();assert(cal.innerHTML.includes('synthetic-call'),service+' remains visible in followup column');
}
console.log('PASS: presencial/readaptación reserve and render 30 minutes; notices and calls preserve behavior; no network or production data.');
