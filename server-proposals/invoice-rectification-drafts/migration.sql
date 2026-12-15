-- An internal draft is not an invoice, has no fiscal number, and never invokes an external queue.
begin;
create sequence public.sales_invoice_rectification_draft_revision_seq as integer;
revoke all on sequence public.sales_invoice_rectification_draft_revision_seq from public,anon,authenticated;
create table public.sales_invoice_rectification_drafts (
 invoice_id uuid primary key references public.sales_invoices(id),
 organization_id uuid not null,
 clinic_id uuid not null,
 issue_date date not null,
 mode text not null check (mode in ('full','concepts','amount')),
 line_indexes integer[] not null default '{}',
 amount numeric,
 reason text not null check (length(btrim(reason)) between 1 and 1000),
 invoice_type text not null check (invoice_type in ('R1','R5')),
 balance_token text not null,
 revision integer not null check (revision>0),
 updated_by uuid not null,
 updated_at timestamptz not null default clock_timestamp()
);
create table public.sales_invoice_rectification_draft_receipts (
 request_id uuid primary key,
 original_invoice_id uuid not null references public.sales_invoices(id),
 invoice_id uuid unique not null references public.sales_invoices(id),
 revision integer not null check (revision>0)
);
alter table public.sales_invoice_rectification_drafts enable row level security;
alter table public.sales_invoice_rectification_draft_receipts enable row level security;
revoke all on public.sales_invoice_rectification_drafts from public,anon,authenticated;
revoke all on public.sales_invoice_rectification_draft_receipts from public,anon,authenticated;
-- All writes lock the original before consulting the draft; this order is shared with v2.
create function public.atlas_rectification_draft_context(p_org uuid,p_clinic uuid,p_invoice uuid,p_lock boolean)
returns public.sales_invoices language plpgsql security definer set search_path to '' as $$
declare orig public.sales_invoices%rowtype;
begin
 if auth.uid() is null or not exists (
   select 1 from public.memberships m where m.user_id=auth.uid() and m.organization_id=p_org and m.active
    and (m.clinic_id is null or m.clinic_id=p_clinic)
    and (m.role in ('owner','administrator') or coalesce((m.permissions->>'payments_write')::boolean,false))
 ) then raise exception 'No tienes permiso para preparar rectificativas.'; end if;
 if p_lock then
  select * into orig from public.sales_invoices where id=p_invoice and organization_id=p_org and clinic_id=p_clinic
   and invoice_type in ('F1','F2') for update;
 else
  select * into orig from public.sales_invoices where id=p_invoice and organization_id=p_org and clinic_id=p_clinic
   and invoice_type in ('F1','F2');
 end if;
 if not found then raise exception 'No se encontró la factura original de esta clínica.'; end if;
 return orig;
end $$;
revoke all on function public.atlas_rectification_draft_context(uuid,uuid,uuid,boolean) from public,anon,authenticated;

create function public.atlas_rectification_draft_json(d public.sales_invoice_rectification_drafts)
returns jsonb language sql immutable set search_path to '' as $$
 select case when d.invoice_id is null then null else jsonb_build_object(
   'invoiceId',d.invoice_id,'issueDate',d.issue_date,'mode',d.mode,'lineIndexes',d.line_indexes,
   'amount',d.amount,'reason',d.reason,'invoiceType',d.invoice_type,'revision',d.revision
 ) end
$$;
revoke all on function public.atlas_rectification_draft_json(public.sales_invoice_rectification_drafts) from public,anon,authenticated;

-- A draft prepared before another credit must be explicitly reviewed and resaved.
create function public.atlas_rectification_draft_balance_token(p_invoice uuid)
returns text language sql stable set search_path to '' as $$
 select md5(coalesce(string_agg(id::text||':'||record_hash,',' order by id),''))
 from public.sales_invoices where original_invoice_id=p_invoice
$$;
revoke all on function public.atlas_rectification_draft_balance_token(uuid) from public,anon,authenticated;

create function public.atlas_rectification_draft_get(p_org uuid,p_clinic uuid,p_invoice uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare d public.sales_invoice_rectification_drafts%rowtype;
begin
 perform public.atlas_rectification_draft_context(p_org,p_clinic,p_invoice,false);
 select * into d from public.sales_invoice_rectification_drafts
  where invoice_id=p_invoice and organization_id=p_org and clinic_id=p_clinic;
 return public.atlas_rectification_draft_json(d)||jsonb_build_object(
  'balanceChanged',d.balance_token is distinct from public.atlas_rectification_draft_balance_token(p_invoice));
end $$;

create function public.atlas_rectification_draft_save(
 p_org uuid,p_clinic uuid,p_invoice uuid,p_issue_date date,p_mode text,p_line_indexes integer[],
 p_amount numeric,p_reason text,p_invoice_type text,p_revision integer
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare orig public.sales_invoices%rowtype; d public.sales_invoice_rectification_drafts%rowtype;
 formal_type text; indexes integer[]:=coalesce(p_line_indexes,'{}'::integer[]);
begin
 orig:=public.atlas_rectification_draft_context(p_org,p_clinic,p_invoice,true);
 if orig.status<>'issued' then raise exception 'La factura ya no admite un borrador de rectificativa.'; end if;
 if p_issue_date is null or not isfinite(p_issue_date) or p_issue_date<(clock_timestamp() at time zone 'Europe/Madrid')::date
  or p_issue_date<orig.issue_date then raise exception 'Elige una fecha prevista de hoy o posterior.'; end if;
 formal_type:=case when orig.invoice_type='F2' then 'R5' else 'R1' end;
 if p_invoice_type is distinct from formal_type then raise exception 'Tipo fiscal incompatible con la factura.'; end if;
 if p_mode is null or p_mode not in ('full','concepts','amount')
  or (p_mode='concepts')<>(cardinality(indexes)>0) or (p_mode='amount')<>(p_amount is not null)
  or coalesce(length(btrim(p_reason)),0) not between 1 and 1000
  or cardinality(indexes)>1000
  or (p_amount is not null and (p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<=0 or p_amount<>round(p_amount,2)))
  or exists(select from unnest(indexes) i where i is null or i<1 or i>jsonb_array_length(orig.lines))
  or cardinality(indexes)<>(select count(distinct i) from unnest(indexes) i) then
  raise exception 'Indica un motivo y un abono válido antes de guardar.';
 end if;
 select * into d from public.sales_invoice_rectification_drafts
  where invoice_id=p_invoice and organization_id=p_org and clinic_id=p_clinic;
 if p_revision is distinct from d.revision then raise exception 'El borrador cambió. Vuelve a abrir la factura.'; end if;
 insert into public.sales_invoice_rectification_drafts(invoice_id,organization_id,clinic_id,issue_date,mode,line_indexes,
   amount,reason,invoice_type,balance_token,revision,updated_by,updated_at)
 values(p_invoice,p_org,p_clinic,p_issue_date,p_mode,indexes,p_amount,btrim(p_reason),formal_type,
   public.atlas_rectification_draft_balance_token(orig.id),
   nextval('public.sales_invoice_rectification_draft_revision_seq'),auth.uid(),clock_timestamp())
 on conflict(invoice_id) do update set issue_date=excluded.issue_date,mode=excluded.mode,line_indexes=excluded.line_indexes,
  amount=excluded.amount,reason=excluded.reason,invoice_type=excluded.invoice_type,
  balance_token=excluded.balance_token,revision=excluded.revision,
  updated_by=excluded.updated_by,updated_at=excluded.updated_at returning * into d;
 return public.atlas_rectification_draft_json(d);
end $$;

create function public.atlas_rectification_draft_delete(
 p_org uuid,p_clinic uuid,p_invoice uuid,p_revision integer
) returns boolean language plpgsql security definer set search_path to '' as $$
begin
 perform public.atlas_rectification_draft_context(p_org,p_clinic,p_invoice,true);
 delete from public.sales_invoice_rectification_drafts
 where invoice_id=p_invoice and organization_id=p_org and clinic_id=p_clinic and revision=p_revision;
 if not found then raise exception 'El borrador cambió. Vuelve a abrir la factura.'; end if;
 return true;
end $$;

create function public.atlas_rectification_draft_issue(
 p_org uuid,p_clinic uuid,p_invoice uuid,p_revision integer,p_request_id uuid
) returns public.sales_invoices language plpgsql security definer set search_path to '' as $$
declare d public.sales_invoice_rectification_drafts%rowtype; orig public.sales_invoices%rowtype;
 result public.sales_invoices%rowtype; receipt public.sales_invoice_rectification_draft_receipts%rowtype;
begin
 if p_request_id is null or p_revision is null then raise exception 'La petición de emisión no es válida.'; end if;
 orig:=public.atlas_rectification_draft_context(p_org,p_clinic,p_invoice,true);
 select * into receipt from public.sales_invoice_rectification_draft_receipts where request_id=p_request_id;
 if found then
  if receipt.original_invoice_id is distinct from orig.id or receipt.revision is distinct from p_revision then
   raise exception 'La referencia de confirmación ya está en uso.';
  end if;
  select * into result from public.sales_invoices where id=receipt.invoice_id and original_invoice_id=orig.id;
  return result;
 end if;
 select * into d from public.sales_invoice_rectification_drafts
  where invoice_id=p_invoice and organization_id=p_org and clinic_id=p_clinic and revision=p_revision;
 if not found then raise exception 'El borrador cambió. Vuelve a abrir la factura.'; end if;
 if d.issue_date is distinct from (clock_timestamp() at time zone 'Europe/Madrid')::date then
  raise exception 'El borrador solo puede emitirse el día elegido. Cambia la fecha si necesitas emitir hoy.';
 end if;
 if d.balance_token is distinct from public.atlas_rectification_draft_balance_token(orig.id) then
  raise exception 'El saldo cambió desde que se guardó el borrador. Revisa los conceptos y vuelve a guardarlo.'; end if;
 result:=public.atlas_rectify_sales_invoice_v2(p_org,p_clinic,p_invoice,d.issue_date,d.mode,d.line_indexes,d.amount,
   d.reason,d.invoice_type,p_request_id);
 insert into public.sales_invoice_rectification_draft_receipts(request_id,original_invoice_id,invoice_id,revision)
   values(p_request_id,orig.id,result.id,p_revision);
 delete from public.sales_invoice_rectification_drafts where invoice_id=d.invoice_id;
 return result;
end $$;

revoke all on function public.atlas_rectification_draft_get(uuid,uuid,uuid) from public,anon;
revoke all on function public.atlas_rectification_draft_save(uuid,uuid,uuid,date,text,integer[],numeric,text,text,integer) from public,anon;
revoke all on function public.atlas_rectification_draft_delete(uuid,uuid,uuid,integer) from public,anon;
revoke all on function public.atlas_rectification_draft_issue(uuid,uuid,uuid,integer,uuid) from public,anon;
grant execute on function public.atlas_rectification_draft_get(uuid,uuid,uuid) to authenticated;
grant execute on function public.atlas_rectification_draft_save(uuid,uuid,uuid,date,text,integer[],numeric,text,text,integer) to authenticated;
grant execute on function public.atlas_rectification_draft_delete(uuid,uuid,uuid,integer) to authenticated;
grant execute on function public.atlas_rectification_draft_issue(uuid,uuid,uuid,integer,uuid) to authenticated;
commit;
