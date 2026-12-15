const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('modules/agenda.html','utf8');
function definition(name){
 const start=source.indexOf('function '+name+'(');
 assert(start>=0,name);
 const end=source.indexOf('\n}',start);
 return source.slice(start,end+2);
}
const context={
 normalizeSearch:s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim(),
 therapiesWithoutProfessional:new Set(['SIS']),
 therapyProfessionalDurations:{'Seguimiento presencial':30,'Seguimiento readaptación':30}
};
vm.createContext(context);
vm.runInContext(definition('atlasIsNonClinicalContactAppointment')+'\n'+definition('professionalDuration'),context);
for(const service of ['Seguimiento presencial','Seguimiento readaptación','SEGUIMIENTO READAPTACIÓN']){
 const row={therapy:service,services:[service],professional:'Profesional sintético',therapists:{[service]:'Profesional sintético'},resources:['Profesional sintético'],time:'17:30',duration:30};
 assert.equal(context.atlasIsNonClinicalContactAppointment(row),false,service);
 assert.equal(context.professionalDuration(row),30,service);
 const {services,...legacy}=row;
 assert.equal(context.atlasIsNonClinicalContactAppointment(legacy),false,'therapy-only record');
 assert.equal(context.professionalDuration({...row,aftercarePhase:'month1',aftercareVisit:'readapt'}),30);
}
// Exercise the real render function, including both resource and hold paths.
const elements={dateLabel:{},view:{value:''},cal:{style:{},querySelectorAll:()=>[]},patientFilter:{hidden:true,value:''},statusFilter:{value:''}};
Object.assign(context,{
 document:{getElementById:id=>elements[id]},dateLabel:()=>'',resources:['Profesional sintético'],professionals:['Profesional sintético'],equipment:[],specialColumns:[],
 window:{},currentDate:'2027-02-01',schedules:{},simulation:[],agendaBlocks:[],AGENDA_FEATURES:{dragDrop:false},lastRenderedAgendaDate:'',
 professionalIntervalsForDate:()=>[[480,1320]],timeStr:m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0'),
 appointmentStartSlot:a=>Number(a.time.slice(0,2))*60+Number(a.time.slice(3)),effectiveStatus:a=>a.status,
 appointmentTherapists:a=>[...new Set([...Object.values(a.therapists||{}),a.professional].filter(Boolean))],
 mins:t=>Number(t.slice(0,2))*60+Number(t.slice(3)),intervalsOverlap:()=>false,
 professionalHoldHtml:a=>'SYNTHETIC_VISIBLE_'+a.id,apptHtml:a=>'SYNTHETIC_VISIBLE_'+a.id,
 ensureCalendarDelegation:()=>{},renderCurrentTimeLine:()=>{},updateStats:()=>{},refreshWaitingRoom:()=>{},refreshWaitlist:()=>{}
});
vm.runInContext(definition('render'),context);
for(const service of ['Seguimiento presencial','Seguimiento readaptación'])for(const direct of [true,false]){
 context.appointments=[{id:'review',date:context.currentDate,time:'17:30',therapy:service,services:[service],professional:'Profesional sintético',resources:direct?['Profesional sintético']:[],duration:30,status:'Pendiente'}];
 context.render();
 assert(elements.cal.innerHTML.includes('SYNTHETIC_VISIBLE_review'),service+' real render, resource='+direct);
}
for(const service of ['Aviso','Avisos','Llamada captación','Llamada seguimiento','Seguimiento 15 días','Seguimiento fisioterapia']){
 const row={therapy:service,services:[service],professional:'Profesional sintético',duration:30};
 assert.equal(context.atlasIsNonClinicalContactAppointment(row),true,service);
 assert.equal(context.professionalDuration(row),0,service);
}
assert.equal(context.professionalDuration({therapy:'SIS',services:['SIS'],duration:30}),0);
assert.equal(context.professionalDuration({therapy:'Fisioterapia',services:['Fisioterapia'],professional:'Profesional sintético',duration:45}),45);
for(const script of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
 if(!/\bsrc\s*=|type\s*=\s*["'](?:application\/json|importmap)/i.test(script[1])&&script[2].trim())new vm.Script(script[2]);
}
console.log('PASS: clinical follow-ups visible in professional columns; contact tasks unchanged; inline syntax valid (synthetic data only).');
