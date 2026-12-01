// Real draft renderer and Alicante mode controls; all patients/configuration synthetic and all network blocked.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const {clinic,fixture,makePlan,planner,apiCode,manual,pair,names,definition}=require('./planning-all-professionals.cjs');
function browserSetup(){const c=fixture(),keys=['professionals','equipment','resources','therapyDurations','therapyProfessionalDurations','professionalCompetencies','therapyCompetencyRequirement','physicalmDynamicProfessionals','alicanteEquipmentConfig','alicanteTherapyProfessionals','alicanteTherapyResources','currentDate'];let code=keys.map(k=>'var '+k+'='+JSON.stringify(c[k])+';').join('\n');code+='\nvar appointments=[],therapiesWithoutProfessional=new Set('+JSON.stringify([...c.therapiesWithoutProfessional])+'),therapyEquipmentKeywords=[[/imoove/,"iMoove"],[/physicalm/,"Physicalm"]];\n';for(const key of ['normalizeSearch','mins','timeStr','samePatientAppointment','intervalsOverlap'])code+='var '+key+'='+c[key].toString()+';\n';const methods=['resourcesForTherapy','professionalsForTherapy','serviceCompetency','qualifiedProfessionals','appointmentTherapists','atlasIsNonClinicalContactAppointment','professionalDuration'];if(clinic==='murcia')methods.unshift('physicalmMode');code+=methods.map(definition).join('\n');code+='\nvar blockFor=()=>false,conflictsFor=()=>[],appointmentWithinAllTherapistSchedules=()=>({ok:true}),agendaActorName=()=>"Synthetic reviewer";function save(){throw Error("Unexpected save")}function render(){throw Error("Unexpected render")}';return code}
(async()=>{
 const c=fixture(),dates={availabilityMode:'dates',availabilityDates:[{date:'2027-01-11',from:'09:00',to:'10:00'},{date:'2027-01-13',from:'09:00',to:'10:00'}]};
 c.appointmentWithinAllTherapistSchedules=a=>({ok:a.professional===names[0]?a.date==='2027-01-11':a.professional===names[2]?a.date==='2027-01-13':false});
 const treatment=clinic==='murcia'?'PHYSICALM DINAMICO':'Onda de choque';
 if(clinic==='alicante')c.appointments.push({id:'synthetic-existing-sis',patientCode:'SYNTHETIC-ONLY',patient:'Paciente exclusivamente ficticio',date:'2027-01-13',time:'09:00',duration:30,therapy:'SIS',services:['SIS'],resource:'SIS',resources:['SIS'],status:'Pendiente'});
 const r=makePlan([...manual,[treatment,1]],dates,c);assert.deepEqual(r.errors,[]);
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',route=>route.abort());
  await page.setContent('<!doctype html><html lang="es"><meta charset="utf-8"><style>body{font-family:Arial}</style><body>Prueba de planificación con datos ficticios</body></html>');
  await page.addScriptTag({content:browserSetup()+'\n'+planner+apiCode});
  await page.evaluate(rows=>appointments.push(...rows),c.appointments);
  await page.evaluate(d=>api.showPlanningDraft(d),r.draft);
  assert.equal(await page.locator('#atlasPlanningDraftApprove').isEnabled(),true);
  const text=await page.locator('#atlasPlanningDraftRows').innerText();assert(text.includes('2027-01-11')&&text.includes('2027-01-13')&&text.includes(names[2]));
  const out=path.join(__dirname,'../out/planning-flexible');fs.mkdirSync(out,{recursive:true});
  await page.screenshot({path:path.join(out,'separate-days.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.locator('#atlasPlanningDraftApprove').isEnabled(),true);
  await page.screenshot({path:path.join(out,'mobile-separate-days.png'),fullPage:true});
  const invalid=JSON.parse(JSON.stringify(r.draft)),row=invalid.created.find(a=>a.therapy===treatment);row.professional=names[0];row.therapists[treatment]=names[0];
  await page.evaluate(d=>api.showPlanningDraft(d),invalid);assert.equal(await page.locator('#atlasPlanningDraftApprove').isEnabled(),false);
  assert.deepEqual(errors,[]);console.log('PASS '+clinic+': separate-day draft approved, selected readaptator visible, desktop/mobile, substituted staff blocked, no page errors');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
