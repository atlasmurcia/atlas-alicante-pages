-- ATLAS Alicante · resumen agregado y envío automático a ATLAS Murcia.
-- El cuerpo contiene exclusivamente facturación, cuatro contadores y sus metas.

create or replace function public.atlas_team_goals_sync_payload(p_period date default null)
returns jsonb
language plpgsql
security definer
set search_path=public,pg_temp
as $$
declare
  v_period date:=coalesce(date_trunc('month',p_period)::date,date_trunc('month',timezone('Europe/Madrid',now()))::date);
  v_org uuid;
  v_clinic uuid;
  v_values jsonb;
  v_targets jsonb;
begin
  select c.organization_id,c.id into strict v_org,v_clinic
  from public.clinics c
  where c.name='FisioSport Alicante';

  v_values:=public.atlas_objectives_alicante_values(v_org,v_clinic,v_period);
  v_targets:=public.atlas_objectives_alicante_targets(v_org,v_clinic,v_period);

  return jsonb_build_object(
    'p_source_clinic','Alicante',
    'p_period',v_period,
    'p_generated_at',now(),
    'p_revenue',coalesce((v_values->>'team_net_invoicing')::numeric,0),
    'p_mbst_sessions',coalesce((v_values->>'team_mbst_paid_sessions')::numeric,0),
    'p_bomba_sessions',coalesce((v_values->>'team_bomba_paid_sessions')::numeric,0),
    'p_robot_traction_sessions',coalesce((v_values->>'team_traction_paid_sessions')::numeric,0),
    'p_brains_sessions',coalesce((v_values->>'team_brains_paid_sessions')::numeric,0),
    'p_revenue_target',coalesce((v_targets->>'team_net_invoicing')::numeric,0),
    'p_mbst_target',coalesce((v_targets->>'team_mbst_paid_sessions')::numeric,0),
    'p_bomba_target',coalesce((v_targets->>'team_bomba_paid_sessions')::numeric,0),
    'p_robot_traction_target',coalesce((v_targets->>'team_traction_paid_sessions')::numeric,0),
    'p_brains_target',coalesce((v_targets->>'team_brains_paid_sessions')::numeric,0)
  );
end
$$;

revoke all on function public.atlas_team_goals_sync_payload(date) from public,anon,authenticated;

create or replace function public.atlas_team_goals_sync_to_murcia()
returns bigint
language plpgsql
security definer
set search_path=public,vault,net,pg_temp
as $$
declare
  v_token text;
  v_url text;
  v_key text;
  v_body jsonb;
  v_request_id bigint;
begin
  select decrypted_secret into v_token from vault.decrypted_secrets where name='atlas_murcia_objectives_sync_token';
  select decrypted_secret into v_url from vault.decrypted_secrets where name='atlas_murcia_objectives_sync_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name='atlas_murcia_publishable_key';
  if v_token is null or v_url is null or v_key is null then raise exception 'Falta la configuración segura de sincronización';end if;

  v_body:=public.atlas_team_goals_sync_payload(null)||jsonb_build_object('p_sync_token',v_token);
  select net.http_post(
    url=>v_url,
    headers=>jsonb_build_object('Content-Type','application/json','apikey',v_key,'Authorization','Bearer '||v_key),
    body=>v_body,
    timeout_milliseconds=>10000
  ) into v_request_id;
  return v_request_id;
end
$$;

revoke all on function public.atlas_team_goals_sync_to_murcia() from public,anon,authenticated;
grant execute on function public.atlas_team_goals_sync_to_murcia() to service_role;

do $$
declare v_job bigint;
begin
  select jobid into v_job from cron.job where jobname='atlas-objectives-sync-murcia' limit 1;
  if v_job is not null then perform cron.unschedule(v_job);end if;
  perform cron.schedule('atlas-objectives-sync-murcia','*/15 * * * *','select public.atlas_team_goals_sync_to_murcia();');
end
$$;

