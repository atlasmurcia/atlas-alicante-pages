(()=>{
 if(window.atlasClinicalFollowUpsV137||typeof renderServiceChecks!=='function')return;
 function registerAlicanteClinicalFollowUpServices(){
  const followUps=[
   {name:'Seguimiento readaptación',competency:'readaptación'},
   {name:'Seguimiento presencial',competency:'fisioterapia'}
  ];
  followUps.forEach(({name,competency})=>{
   if(!therapies.includes(name))therapies.push(name);
   const eligible=professionals.filter(professional=>(professionalCompetencies[professional]||[]).includes(competency));
   therapyDurations[name]=30;
   therapyProfessionalDurations[name]=30;
   therapiesWithoutProfessional.delete(name);
   therapyCompetencyRequirement[name]=competency;
   alicanteTherapyResources[name]=eligible;
   alicanteTherapyProfessionals[name]=eligible;
  });
 }
 const baseRenderServiceChecks=renderServiceChecks;
 renderServiceChecks=function(){
  registerAlicanteClinicalFollowUpServices();
  return baseRenderServiceChecks();
 };
 renderServiceChecks();
 window.atlasClinicalFollowUpsV137=true;
})();
