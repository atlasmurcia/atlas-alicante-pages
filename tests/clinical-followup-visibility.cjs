const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'../modules/agenda.html'),'utf8');
const classify=html.slice(html.indexOf('function atlasIsNonClinicalContactAppointment('),html.indexOf('function conflictsInSet('));
const duration=html.slice(html.indexOf('function professionalDuration('),html.indexOf('const professionalCompetencies='));
const context={normalizeSearch:s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase(),therapiesWithoutProfessional:new Set(),therapyProfessionalDurations:{'Seguimiento presencial':30,'Seguimiento readaptación':30}};
vm.runInNewContext(classify+'\n'+duration,context);
for(const service of ['Seguimiento presencial','Seguimiento readaptación']){
 const appointment={services:[service],therapy:service,professional:'Terapeuta sintético',resources:['Terapeuta sintético'],duration:30};
 assert.equal(context.atlasIsNonClinicalContactAppointment(appointment),false);
 assert.equal(context.professionalDuration(appointment),30);
 assert.equal(context.atlasIsNonClinicalContactAppointment({therapy:service}),false);
 assert.equal(context.atlasIsNonClinicalContactAppointment({...appointment,services:['Aviso',service]}),false);
}
for(const service of ['Aviso','Avisos','Llamada captación','Llamada seguimiento · 15 días','Seguimiento fisioterapia']){
 const appointment={services:[service],therapy:service,professional:'Terapeuta sintético',duration:30};
 assert.equal(context.atlasIsNonClinicalContactAppointment(appointment),true);
 assert.equal(context.professionalDuration(appointment),0);
}
assert.equal(context.atlasIsNonClinicalContactAppointment({services:['Fisioterapia'],therapy:'Fisioterapia'}),false);
console.log('PASS: seguimientos clínicos visibles con 30 minutos; llamadas y avisos sin reserva profesional');

const renderSource=html.slice(html.indexOf('function render(){'),html.indexOf('function effectiveStatus('));
const column='Terapeuta sintético',cal={style:{},dataset:{},innerHTML:''};
const elements={dateLabel:{textContent:''},view:{value:'all'},cal,patientFilter:{hidden:true},statusFilter:{value:''}};
const cards=[];
Object.assign(context,{document:{getElementById:id=>elements[id]},dateLabel:()=>'',resources:[column],specialColumns:[],professionals:[column],equipment:[],window:{},currentDate:'2026-12-23',schedules:{},simulation:[],agendaBlocks:[],AGENDA_FEATURES:{dragDrop:false},lastRenderedAgendaDate:'',professionalIntervalsForDate:()=>[[540,840]],timeStr:m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0'),mins:t=>{const [h,m]=t.split(':').map(Number);return h*60+m},appointmentStartSlot:a=>{const [h,m]=a.time.split(':').map(Number);return h*60+Math.floor(m/15)*15},appointmentTherapists:a=>[a.professional],intervalsOverlap:()=>false,professionalHoldHtml:(a,r)=>{cards.push([a.id,r]);return '<div>synthetic card</div>'},apptHtml:(a,sim,r)=>{cards.push([a.id,r]);return '<div>synthetic card</div>'},ensureCalendarDelegation:()=>{},renderCurrentTimeLine:()=>{},updateStats:()=>{},refreshWaitingRoom:()=>{},refreshWaitlist:()=>{}});
vm.runInNewContext(renderSource,context);
for(const service of ['Seguimiento presencial','Seguimiento readaptación']){
 cards.length=0;context.appointments=[{id:'synthetic-followup',date:'2026-12-23',time:'09:00',duration:30,status:'Pendiente',services:[service],therapy:service,resources:[column],resource:column,professional:column}];
 context.render();
 assert(cards.some(([id,resource])=>id==='synthetic-followup'&&resource===column),'The real calendar renderer must draw the follow-up in its clinician column');
}
console.log('PASS: render() dibuja ambos seguimientos en la columna profesional');
