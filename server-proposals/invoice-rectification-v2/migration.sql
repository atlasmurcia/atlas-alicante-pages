-- Alicante: install only after fiscal and PDF/email review; no AEAT transport is activated.
begin;
-- Order newly inserted records by actual write time, not transaction start.
alter table public.sales_invoices alter column created_at set default clock_timestamp();
alter table public.sales_invoices drop constraint sales_invoices_invoice_type_check;
alter table public.sales_invoices add constraint sales_invoices_invoice_type_check
  check (invoice_type in ('F1','F2','R1','R5'));
drop index public.sales_invoices_one_active_rectification_uq;
create index sales_invoices_rectification_origin_idx on public.sales_invoices(original_invoice_id)
  where original_invoice_id is not null;
create unique index sales_invoice_events_rectification_request_uq
  on public.sales_invoice_events (organization_id, clinic_id, (detail->>'request_id'))
  where event_type='rectified' and detail ? 'request_id';

create function public.atlas_rectify_sales_invoice_v2(
  p_organization_id uuid,p_clinic_id uuid,p_invoice_id uuid,p_issue_date date,
  p_mode text,p_line_indexes integer[],p_amount numeric,p_reason text,p_invoice_type text,p_request_id uuid
) returns public.sales_invoices language plpgsql security definer set search_path to '' as $$
declare
  orig public.sales_invoices%rowtype;
  rect public.sales_invoices%rowtype;
  series_row public.sales_invoice_series%rowtype;
  payload jsonb;
  lines_out jsonb:='[]';
  line record;
  historical record;
  selected integer[]:=coalesce(p_line_indexes,'{}'::integer[]);
  today date;
  yr integer;
  idx integer;
  grosses numeric[] := '{}';
  nets numeric[] := '{}';
  rates numeric[] := '{}';
  used_gross numeric[] := '{}';
  used_net numeric[] := '{}';
  old_gross numeric;
  old_net numeric;
  old_used_gross numeric;
  old_used_net numeric;
  remaining numeric;
  budget numeric;
  take_gross numeric;
  take_net numeric;
  total_gross numeric:=0;
  total_net numeric:=0;
  total_tax numeric:=0;
  selected_rates numeric;
  invoice_rate numeric:=0;
  contains_exempt boolean:=false;
  previous_hash text;
  canonical text;
begin
  if auth.uid() is null then raise exception 'Debes iniciar sesión.'; end if;
  if not exists (
    select 1 from public.memberships m
    where m.user_id=auth.uid() and m.organization_id=p_organization_id and m.active
      and (m.clinic_id is null or m.clinic_id=p_clinic_id)
      and (m.role in ('owner','administrator') or coalesce((m.permissions->>'payments_write')::boolean,false))
  ) then raise exception 'No tienes permiso para emitir rectificativas.'; end if;
  if nullif(trim(p_reason),'') is null or length(trim(p_reason))>1000 then
    raise exception 'Indica un motivo de hasta 1000 caracteres.';
  end if;
  if p_request_id is null or p_mode is null or p_mode not in ('full','concepts','amount') then
    raise exception 'La solicitud del abono no es válida.';
  end if;
  if cardinality(selected)>1000 or exists(select 1 from unnest(selected) x where x is null or x<1)
      or cardinality(selected)<>(select count(distinct x) from unnest(selected) x) then
    raise exception 'La selección de conceptos no es válida.';
  end if;
  select coalesce(array_agg(x order by x),'{}'::integer[]) into selected from unnest(selected) x;
  if (p_mode='concepts')<>(cardinality(selected)>0) or (p_mode='amount')<>(p_amount is not null)
    or (p_amount is not null and (p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<=0 or p_amount<>round(p_amount,2))) then
    raise exception 'Introduce un importe positivo de hasta dos decimales o selecciona los conceptos.';
  end if;
  payload:=jsonb_build_object('date',p_issue_date,'mode',p_mode,'indexes',to_jsonb(selected),
    'amount',p_amount,'reason',trim(p_reason),'invoice_type',p_invoice_type);

  -- Serialize all rectifications and F3 substitution of this same original.
  select * into orig from public.sales_invoices
   where id=p_invoice_id and organization_id=p_organization_id and clinic_id=p_clinic_id
     and original_invoice_id is null for update;
  if not found then raise exception 'No se encontró la factura original de esta clínica.'; end if;
  select s.* into rect from public.sales_invoice_events e join public.sales_invoices s on s.id=e.invoice_id
   where e.organization_id=p_organization_id and e.clinic_id=p_clinic_id and e.event_type='rectified'
     and e.detail ? 'request_id' and e.detail->>'request_id'=p_request_id::text
     and e.detail->'request_payload'=payload and s.original_invoice_id=orig.id;
  if found then return rect; end if;
  if orig.status<>'issued' then raise exception 'La factura ya está abonada por completo o sustituida.'; end if;
  if p_invoice_type is null or
     not ((orig.invoice_type='F2' and p_invoice_type='R5')
       or (orig.invoice_type='F1' and p_invoice_type='R1')) then
    raise exception 'El tipo fiscal de rectificación no corresponde a la factura original.';
  end if;
  today:=(clock_timestamp() at time zone 'Europe/Madrid')::date;
  if p_issue_date is distinct from today or today<orig.issue_date then
    raise exception 'La fecha de expedición debe ser la fecha real de emisión (hoy, hora peninsular).';
  end if;
  if jsonb_typeof(orig.lines) is distinct from 'array' or jsonb_array_length(orig.lines)=0 or orig.total<=0 then
    raise exception 'No se pueden conciliar los conceptos históricos de esa factura.';
  end if;
  for line in select value,ordinality::integer i from jsonb_array_elements(orig.lines) with ordinality
  loop
    idx:=line.i;
    if not (line.value ?& array['total','subtotal','tax_amount','tax_rate'])
       or exists (select 1 from unnest(array['total','subtotal','tax_amount','tax_rate']) k
                  where coalesce(line.value->>k,'') !~ '^[0-9]+([.][0-9]+)?$') then
      raise exception 'El desglose fiscal del concepto % no está disponible.',idx;
    end if;
    grosses[idx]:=(line.value->>'total')::numeric;
    nets[idx]:=(line.value->>'subtotal')::numeric;
    rates[idx]:=(line.value->>'tax_rate')::numeric;
    if grosses[idx]<>round(grosses[idx],2) or nets[idx]<>round(nets[idx],2)
       or grosses[idx]-nets[idx]<>(line.value->>'tax_amount')::numeric then
      raise exception 'El desglose fiscal del concepto % no cuadra.',idx;
    end if;
    used_gross[idx]:=0; used_net[idx]:=0;
  end loop;
  if (select sum(x) from unnest(grosses) x)<>orig.total or
     (select sum(x) from unnest(nets) x)<>orig.subtotal or orig.total-orig.subtotal<>orig.tax_amount then
    raise exception 'El desglose fiscal de la factura original no cuadra; no se ha emitido nada.';
  end if;

  for historical in select invoice_type,lines from public.sales_invoices
    where original_invoice_id=orig.id and organization_id=p_organization_id and clinic_id=p_clinic_id
  loop
    if historical.invoice_type='F3' then raise exception 'La factura simplificada ya fue sustituida.'; end if;
    for line in select value from jsonb_array_elements(historical.lines)
    loop
      if coalesce(line.value->>'original_line_index','') !~ '^[1-9][0-9]{0,8}$' then
        raise exception 'Hay una rectificativa anterior sin desglose por concepto. Consulta con Administración.';
      end if;
      idx:=(line.value->>'original_line_index')::integer;
      if idx>cardinality(grosses) then raise exception 'El desglose de abonos anteriores no cuadra.'; end if;
      used_gross[idx]:=used_gross[idx]+(line.value->>'total')::numeric;
      used_net[idx]:=used_net[idx]+(line.value->>'subtotal')::numeric;
    end loop;
  end loop;
  if exists(select from generate_subscripts(grosses,1) i where used_gross[i] is null or used_net[i] is null or
    used_gross[i]<0 or used_gross[i]>grosses[i] or used_net[i]<0 or used_net[i]>nets[i] or
    used_gross[i]-used_net[i]<0 or used_gross[i]-used_net[i]>grosses[i]-nets[i]) then
    raise exception 'El desglose de abonos anteriores no cuadra.';
  end if;
  select sum(grosses[i]-used_gross[i]),
    count(distinct rates[i]::text||':'||coalesce(orig.lines->(i-1)->>'tax_treatment',''))
    into remaining,selected_rates from generate_subscripts(grosses,1) i where grosses[i]>used_gross[i];
  if coalesce(remaining,0)<=0 then raise exception 'No queda saldo para rectificar.'; end if;
  if p_mode='amount' and selected_rates<>1 then
    raise exception 'Hay distintos tratamientos de IVA. Selecciona los conceptos del abono.';
  end if;
  if p_mode='amount' and p_amount>=remaining then
    raise exception 'El importe parcial debe ser inferior al saldo pendiente de % €.',remaining;
  end if;
  if p_mode='concepts' and exists(select from unnest(selected) i where
      i>cardinality(grosses) or grosses[i]<=used_gross[i]) then
    raise exception 'Algún concepto no tiene saldo pendiente. Vuelve a abrir la factura.';
  end if;

  budget:=p_amount;
  for line in select value,ordinality::integer i from jsonb_array_elements(orig.lines) with ordinality
  loop
    idx:=line.i; old_gross:=grosses[idx]; old_net:=nets[idx];
    old_used_gross:=used_gross[idx]; old_used_net:=used_net[idx];
    continue when old_gross=old_used_gross or (p_mode='concepts' and not idx=any(selected))
      or (p_mode='amount' and budget<=0);
    take_gross:=case when p_mode='amount' then least(old_gross-old_used_gross,budget) else old_gross-old_used_gross end;
    -- Cumulative rounding preserves the original exact net/tax on the last cent.
    take_net:=round(old_net*(old_used_gross+take_gross)/old_gross,2)-old_used_net;
    if take_net<0 or take_net>take_gross or take_net>old_net-old_used_net
      or take_gross-take_net>(old_gross-old_net)-(old_used_gross-old_used_net) then
      raise exception 'No se pudo repartir el importe con el IVA original.';
    end if;
    if p_mode='amount' then budget:=budget-take_gross; end if;
    total_gross:=total_gross+take_gross; total_net:=total_net+take_net;
    total_tax:=total_tax+take_gross-take_net;
    invoice_rate:=greatest(invoice_rate,rates[idx]);
    contains_exempt:=contains_exempt or rates[idx]=0;
    lines_out:=lines_out||jsonb_build_array(
      (line.value - 'amount' - 'line_discount_percent' - 'discountPercent' - 'discount_percent'
        - 'discountAmount' - 'discount_amount' - 'line_discount_amount') ||
      jsonb_build_object('original_line_index',idx,'quantity',1,'unit_price',take_gross,
        'subtotal',take_net,'tax_amount',take_gross-take_net,'total',take_gross));
  end loop;
  if total_gross<=0 or (p_mode<>'full' and total_gross>=remaining)
      or (p_mode='amount' and (budget<>0 or total_gross<>p_amount)) then
    raise exception 'Selecciona un abono parcial inferior al saldo, o elige abono total.';
  end if;

  yr:=extract(year from today)::integer;
  -- The existing ordinary writer locks its fiscal year. Acquire existing
  -- ordinary series in a stable order before allocating the rectification.
  insert into public.sales_invoice_series(organization_id,clinic_id,fiscal_year,document_class,prefix,next_number)
    values(p_organization_id,p_clinic_id,yr,'invoice','ALC-F-'||yr,1)
    on conflict (organization_id,clinic_id,fiscal_year,document_class) do nothing;
  perform 1 from public.sales_invoice_series where organization_id=p_organization_id and clinic_id=p_clinic_id
    and document_class='invoice' order by fiscal_year for update;
  insert into public.sales_invoice_series(organization_id,clinic_id,fiscal_year,document_class,prefix,next_number)
    values(p_organization_id,p_clinic_id,yr,'rectification','ALC-R-'||yr,1)
    on conflict (organization_id,clinic_id,fiscal_year,document_class) do nothing;
  select * into series_row from public.sales_invoice_series
    where organization_id=p_organization_id and clinic_id=p_clinic_id and fiscal_year=yr and document_class='rectification' for update;
  if p_issue_date is distinct from (clock_timestamp() at time zone 'Europe/Madrid')::date then
    raise exception 'Ha cambiado la fecha de emisión. Vuelve a abrir la factura.';
  end if;
  select record_hash into previous_hash from public.sales_invoices
    where organization_id=p_organization_id and clinic_id=p_clinic_id order by created_at desc,id desc limit 1;
  canonical:=concat_ws('|',p_organization_id,p_clinic_id,series_row.prefix,series_row.next_number,today,
    p_invoice_type,orig.id,-total_gross,-total_net,-total_tax,lines_out::text,trim(p_reason),coalesce(previous_hash,''));
  insert into public.sales_invoices(organization_id,clinic_id,payment_id,original_invoice_id,invoice_type,series,
    sequence_number,invoice_number,issue_date,issuer,recipient,lines,subtotal,tax_rate,tax_amount,total,
    exemption_reason,rectification_reason,prior_hash,record_hash,created_by,created_at)
  values(p_organization_id,p_clinic_id,orig.payment_id,orig.id,p_invoice_type,series_row.prefix,
    series_row.next_number,series_row.prefix||'-'||lpad(series_row.next_number::text,6,'0'),today,orig.issuer,orig.recipient,
    lines_out,-total_net,invoice_rate,-total_tax,-total_gross,case when contains_exempt then orig.exemption_reason end,
    trim(p_reason),previous_hash,encode(extensions.digest(canonical,'sha256'),'hex'),auth.uid(),clock_timestamp())
  returning * into rect;
  if total_gross=remaining then update public.sales_invoices set status='rectified' where id=orig.id; end if;
  update public.sales_invoice_series set next_number=next_number+1,updated_at=now() where id=series_row.id;
  insert into public.sales_invoice_events(organization_id,clinic_id,invoice_id,event_type,detail,created_by)
  values(p_organization_id,p_clinic_id,rect.id,'rectified',
    jsonb_build_object('original_invoice_id',orig.id,'reason',trim(p_reason),'request_id',p_request_id,
      'request_payload',payload),auth.uid());
  return rect;
end $$;
revoke all on function public.atlas_rectify_sales_invoice_v2(uuid,uuid,uuid,date,text,integer[],numeric,text,text,uuid) from public,anon;
grant execute on function public.atlas_rectify_sales_invoice_v2(uuid,uuid,uuid,date,text,integer[],numeric,text,text,uuid) to authenticated;
commit;
