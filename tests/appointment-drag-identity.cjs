const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const source=fs.readFileSync(__dirname+'/../modules/agenda.html','utf8');
const helperStart=source.indexOf('const appointmentUiKeys=new WeakMap();');
const helperEnd=source.indexOf('appointments.forEach(a=>',helperStart);
assert(helperStart>=0&&helperEnd>helperStart,'agenda must define per-appointment UI identity');
const helper=source.slice(helperStart,helperEnd);
assert(source.includes('data-ui-key="${sim?\'\':appointmentUiKey(a)}"'),'appointment cards must render their UI identity');

const dragStart=source.lastIndexOf('window.dropAppointmentToCell=async function(target,time){');
const dragEnd=source.indexOf('\n };',dragStart);
assert(dragStart>=0&&dragEnd>dragStart,'agenda must expose the current drag handler');
const drag=source.slice(dragStart+'window.dropAppointmentToCell='.length,dragEnd+3).trim().replace(/;$/,'');

const first={id:'legacy-duplicate',centralId:'central-1',resource:'Equipo A',resources:['Equipo A'],time:'09:00',duration:30,services:['Fisioterapia'],status:'Pendiente',history:[]};
const second={id:'legacy-duplicate',centralId:'central-2',resource:'Equipo A',resources:['Equipo A'],time:'09:00',duration:30,services:['Fisioterapia'],status:'Pendiente',history:[]};
const appointments=[first,second],events=[];
const env={appointments,WeakMap,Date,JSON,Set,draggedAppointment:null,professionals:[],mins:t=>Number(t.slice(0,2))*60+Number(t.slice(3)),timeStr:m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0'),appointmentUiKeys:null,appointmentUiSeq:0,blockFor:()=>null,appointmentWithinProfessionalSchedule:()=>({ok:true}),conflictsFor:()=>[],agendaActorName:()=> 'Operador ficticio',logAgenda:()=>{},save:()=>{},render:()=>{},alert:m=>events.push(m)};
const context=vm.createContext(env);
vm.runInContext(helper,context);
const firstKey=vm.runInContext('appointmentUiKey(appointments[0])',context);
const secondKey=vm.runInContext('appointmentUiKey(appointments[1])',context);
assert.notEqual(firstKey,secondKey,'duplicate local ids must still have distinct drag identities');
env.draggedAppointment={key:secondKey,source:'Equipo A'};
env.window={atlasAppointmentChangeNotice:{CANCELLED:Symbol('cancelled'),choose:async()=>null},atlasPersistAppointmentCentral:async appointment=>events.push(['persist',appointment.centralId])};
const drop=vm.runInContext('('+drag+')',context);
module.exports=(async()=>{
 await drop('Equipo A','10:00');
 assert.deepEqual(events,[['persist','central-2']]);
 assert.equal(env.appointments[0],first,'the sibling appointment must keep its original identity');
 assert.equal(env.appointments[0].time,'09:00','the sibling appointment must not move');
 assert.equal(env.appointments[1].time,'10:00','the selected appointment must move');
 console.log('PASS dragging one of two appointments with the same local id preserves the other appointment');
})().catch(error=>{console.error(error);process.exit(1)});
