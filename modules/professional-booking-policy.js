(function(root){
 'use strict';
 const onboarding=Object.freeze({name:'Rafael Gomis Sala',availableFrom:'2026-12-09',automaticBookingFrom:'2026-12-21',columnAfter:'Enrique González Padilla'});
 function profile(value){const p=typeof value==='string'?{name:value}:value||{};return p.name===onboarding.name?{...p,availableFrom:onboarding.availableFrom,automaticBookingFrom:onboarding.automaticBookingFrom,columnAfter:onboarding.columnAfter}:p}
 function allowed(value,date,mode='manual'){
  const p=profile(value),limited=Boolean(p.availableFrom||p.automaticBookingFrom);
  if(p.active===false)return false;
  if(!limited)return true;
  const day=String(date||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;
  if(p.availableFrom&&day<p.availableFrom)return false;
  return mode==='manual'||!p.automaticBookingFrom||day>=p.automaticBookingFrom;
 }
 function order(profiles){const result=[...profiles];for(const p of profiles){const rule=profile(p);if(!rule.columnAfter)continue;const at=result.indexOf(p);result.splice(at,1);const after=result.findIndex(x=>x.name===rule.columnAfter);result.splice(after<0?result.length:after+1,0,p)}return result}
 function assigned(a){return [...new Set([a.professional,...Object.values(a.therapists||{}),...(a.professionals||[]),...(a.resources||[a.resource])].filter(Boolean))]}
 function appointmentAllowed(a,profiles=[],mode='automatic'){return assigned(a).every(name=>allowed(profiles.find(p=>p.name===name)||{name},a.date,mode))}
 const api=Object.freeze({onboarding,allowed,order,assigned,appointmentAllowed});
 root.atlasProfessionalBooking=api;
 if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof window==='object'?window:globalThis);
