const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),kit=require('./planning-all-professionals.cjs'),clinic=kit.clinic;
{
 function fixture(){const c=kit.fixture();c.schedules=Object.fromEntries(kit.names.map((name,i)=>[name,Object.fromEntries([1,2,3,4,5].map(day=>[day,i<2?[[600,660],[960,1020]]:[[540,600],[900,960]]]))]));c.agendaAvailabilityOverrides=[];c.physicalmUnscheduledAssistant=()=>false;vm.runInContext(['professionalIntervalsForDate','appointmentWithinProfessionalSchedule','appointmentWithinAllTherapistSchedules'].map(kit.definition).join('\n'),c);vm.runInContext(fs.readFileSync(root+'/modules/aftercare-planning.js','utf8'),c);return c;}
 const originals=[{id:'synthetic-original',date:'2027-01-11',time:'10:00',duration:30,therapy:'SIS',services:['SIS'],status:'Realizada'}];
 const plan={...kit.base,days:[1,2,3,4,5],weeklyWindows:[1,2,3,4,5].map(day=>({day,from:'08:00',to:'20:00'})),lines:[['SIS',1]],aftercare:{followups:true,reactivation:false}};
 for(const mode of ['split','closed','override','no-staff']){
  const c=fixture();
  if(mode==='closed')c.agendaAvailabilityOverrides=kit.names.map(resource=>({date:'2027-02-11',resource,kind:'closed'}));
  if(mode==='override')c.agendaAvailabilityOverrides=kit.names.map(resource=>({date:'2027-02-11',resource,kind:'open',start:'17:00',end:'19:00'}));
  if(mode==='no-staff')c.schedules={};
  const before=JSON.stringify(c.appointments),after=c.window.atlasBuildAftercareDraft(structuredClone(plan),kit.patient,originals);
  assert.equal(JSON.stringify(c.appointments),before);
  for(const row of after.created)assert(c.appointmentWithinAllTherapistSchedules(row).ok,JSON.stringify(row));
  if(mode==='no-staff'){assert(after.pending.length);assert(!after.created.some(r=>r.professional));}
  else {assert.equal(after.pending.length,0);assert(after.created.some(r=>r.aftercareVisit==='osteo'));assert(after.created.some(r=>r.aftercareVisit==='readapt'));}
  console.log('PASS',clinic,mode,'rows',after.created.length);
 }
 const c=fixture(),after=c.window.atlasBuildAftercareDraft(structuredClone(plan),kit.patient,originals),draft={plan,patient:kit.patient,created:after.created,aftercare:after,attach:true,replaceable:[],skipped:[]};
 const bad=draft.created.find(r=>r.aftercareVisit==='osteo');bad.time='08:00';assert.equal(c.appointmentWithinAllTherapistSchedules(bad).ok,false);
 assert(c.api.planningRuleViolations(draft).some(e=>e.includes('Seguimiento presencial')));
 for(const attach of [true,false])for(const visit of ['osteo','readapt'])for(const time of ['08:00','10:45','20:00']){const f=fixture(),a=f.window.atlasBuildAftercareDraft(structuredClone(plan),kit.patient,originals),d={...draft,attach,aftercare:a,created:a.created};d.created.find(r=>r.aftercareVisit===visit).time=time;assert(f.api.planningRuleViolations(d).some(e=>e.includes('Seguimiento presencial')),visit+' '+time);f.api.setDraft(d);f.api.applyPlanningDraft();assert(f.alerts.some(e=>e.includes('Seguimiento presencial')));assert.equal(f.appointments.length,0);}
 console.log('PASS',clinic,'review and approval reject both assigned reviews outside shifts and across shift end; zero writes');
 module.exports={fixture,plan,originals};
}
