(function(root){
  'use strict';

  const METRICS=[
    {key:'team_net_invoicing',step:5000},
    {key:'team_traction_paid_sessions',step:10},
    {key:'team_mbst_paid_sessions',step:10},
    {key:'team_bomba_paid_sessions',step:10},
    {key:'team_brains_paid_sessions',step:10}
  ];
  const month=value=>String(value||'').slice(0,7);
  const monthStart=value=>/^\d{4}-(0[1-9]|1[0-2])$/.test(String(value||''))?String(value)+'-01':null;

  async function list(db,context,payload={}){
    const period=String(payload.period||new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Madrid'}).slice(0,7));
    const date=monthStart(period);
    if(!date)throw new Error('Mes no válido.');
    const [settings,snapshot]=await Promise.all([
      db.from('clinic_settings').select('payload').eq('organization_id',context.organizationId).eq('clinic_id',context.clinicId).eq('section','other').maybeSingle(),
      db.rpc('atlas_objectives_alicante_snapshot',{p_organization_id:context.organizationId,p_clinic_id:context.clinicId,p_period:date})
    ]);
    if(settings.error)throw settings.error;
    if(snapshot.error)throw snapshot.error;
    const configured=settings.data?.payload?.team_goals?.periods?.[period]||{};
    const comparison=settings.data?.payload?.team_goals_murcia_comparison;
    const values=snapshot.data?.values||{},targets=snapshot.data?.targets||{};
    const metrics=Object.fromEntries(METRICS.map(({key})=>{
      const actual=values[key],target=targets[key];
      if(!Number.isFinite(actual)||!Number.isFinite(target))throw new Error('El servidor no devolvió todos los objetivos del mes.');
      const active=target>0;
      return [key,{actual,target,active,percentage:active?actual/target*100:null,
        remaining:active?Math.max(0,target-actual):null,explicit:Object.hasOwn(configured,key)}];
    }));
    return {period,clinic:{name:'Alicante',metrics},
      comparison:comparison?.period===period?comparison:null,
      rule:{moneyStep:5000,sessionStep:10},
      notices:snapshot.data};
  }

  async function saveTargets(db,context,payload={}){
    const period=month(payload.period),values=payload.metrics||{};if(!monthStart(period))throw new Error('Mes no válido.');
    const current=await db.from('clinic_settings').select('id,payload').eq('organization_id',context.organizationId).eq('clinic_id',context.clinicId).eq('section','other').maybeSingle();if(current.error)throw current.error;
    const currentPayload=current.data?.payload||{},currentGoals=currentPayload.team_goals||{};
    const metrics=Object.fromEntries(METRICS.map(metric=>{const item=values[metric.key]||{},target=Math.max(0,Number(item.target||0)),active=item.active!==false&&target>0;return[metric.key,{target,active,step:metric.step}]})),payloadValue={...currentPayload,team_goals:{...currentGoals,version:1,rule:{money_step:5000,session_step:10,paid_budget_required:true},periods:{...(currentGoals.periods||{}),[period]:metrics}}};
    const row={organization_id:context.organizationId,clinic_id:context.clinicId,section:'other',payload:payloadValue,updated_by:context.userId,updated_at:new Date().toISOString()},saved=current.data?await db.from('clinic_settings').update(row).eq('id',current.data.id).select('payload,updated_at').single():await db.from('clinic_settings').insert(row).select('payload,updated_at').single();if(saved.error)throw saved.error;return{payload:saved.data?.payload?.team_goals,updated_at:saved.data?.updated_at};
  }

  root.atlasTeamGoalsList=list;root.atlasTeamGoalsSaveTargets=saveTargets;
  if(typeof module!=='undefined'&&module.exports)module.exports={list};
})(typeof window!=='undefined'?window:globalThis);
