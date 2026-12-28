-- Standalone, first installation only. Unverified intake has no grant or customer update path.
begin;
create schema if not exists private;
create table private.site_inquiries(
 id uuid primary key default gen_random_uuid(),
 form text not null check(form in ('start','shop-quiz','contact','order-text')),
 data jsonb not null check(jsonb_typeof(data)='object'),
 state text not null check(state in ('recorded','new','working','closed')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check ((form in ('start','shop-quiz'))=(state='recorded'))
);
create table private.inquiry_receipts(
 request_id uuid primary key,
 inquiry_id uuid not null references private.site_inquiries(id) on delete cascade,
 created_at timestamptz not null default now()
);
create index inquiry_by_time on private.site_inquiries(created_at);
create index receipt_by_inquiry on private.inquiry_receipts(inquiry_id);
alter table private.site_inquiries enable row level security;
alter table private.inquiry_receipts enable row level security;
revoke all on private.site_inquiries,private.inquiry_receipts from public,anon,authenticated;

create function public.record_site_inquiry(p_request uuid,p_form text,p_data jsonb)
returns text language plpgsql security definer set search_path='' as $$
declare prior private.site_inquiries%rowtype; target uuid; permitted text[]; item jsonb;
begin
 if p_request is null or p_form is null or p_form not in ('start','shop-quiz','contact','order-text')
    or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>16384
 then raise exception 'invalid inquiry'; end if;
 permitted:=array['first_name','email','channel'];
 if p_form='contact' then permitted:=permitted||array['topic','message','phone']; end if;
 if p_form='order-text' then permitted:=permitted||array['phone','items','fulfillment']; end if;
 if (p_data-permitted)<>'{}'::jsonb or exists(select from jsonb_each(p_data-'items') where jsonb_typeof(value)<>'string')
   or coalesce(length(btrim(p_data->>'first_name')),0) not between 1 and 80
   or coalesce(p_data->>'channel','') not in ('social','search','qr_code','email_newsletter','direct','other')
   or (p_form<>'order-text' and not (p_data?'email'))
   or (p_data?'email' and (length(p_data->>'email')>254 or (p_data->>'email') !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'))
   or (p_data?'phone' and (p_data->>'phone') !~ '^[+]1[0-9]{10}$')
 then raise exception 'invalid fields'; end if;
 if p_form='contact' and (coalesce(length(btrim(p_data->>'message')),0) not between 1 and 2000
   or coalesce(p_data->>'topic','') not in ('general','product','order','partnership','other'))
 then raise exception 'invalid message'; end if;
 if p_form='order-text' then
   if not (p_data?'phone') or coalesce(p_data->>'fulfillment','') not in ('shipping','local_delivery')
     or jsonb_typeof(p_data->'items') is distinct from 'array' or jsonb_array_length(p_data->'items') not between 1 and 99
   then raise exception 'invalid inquiry items'; end if;
   for item in select value from jsonb_array_elements(p_data->'items') loop
     if (item-array['priceId','quantity'])<>'{}'::jsonb or coalesce(item->>'priceId','') !~ '^price_[A-Za-z0-9]{1,100}$'
       or jsonb_typeof(item->'quantity') is distinct from 'number' or (item->>'quantity') !~ '^[1-9][0-9]?$'
     then raise exception 'invalid item'; end if;
   end loop;
 end if;
 -- Serialize the short critical section without using a contact as a customer identifier.
 perform pg_catalog.pg_advisory_xact_lock(714203,20261228);
 select i.* into prior from private.inquiry_receipts r join private.site_inquiries i on i.id=r.inquiry_id
   where r.request_id=p_request;
 if found then
   if prior.form=p_form and prior.data=p_data then return 'received'; end if;
   return 'conflict';
 end if;
 select id into target from private.site_inquiries where form=p_form and data=p_data
   and created_at>now()-interval '10 minutes' order by created_at desc limit 1;
 if target is null then
   if (select count(*) from private.site_inquiries where created_at>now()-interval '1 hour'
        and form=p_form and coalesce(data->>'email',data->>'phone')=coalesce(p_data->>'email',p_data->>'phone'))>=10
   then return 'limited'; end if;
   insert into private.site_inquiries(form,data,state) values(p_form,p_data,
     case when p_form in ('contact','order-text') then 'new' else 'recorded' end) returning id into target;
 end if;
 if (select count(*) from private.inquiry_receipts where inquiry_id=target)>=20 then return 'limited'; end if;
 insert into private.inquiry_receipts(request_id,inquiry_id) values(p_request,target);
 return 'received';
end;
$$;
revoke all on function public.record_site_inquiry(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.record_site_inquiry(uuid,text,jsonb) to service_role;

-- Operator-only workflow. No public HTTP status or lookup endpoint.
create function private.move_inquiry(p_id uuid,p_from text,p_to text)
returns boolean language plpgsql set search_path='' as $$
begin
 if p_from is null or p_to is null or (p_from,p_to) not in
     (('new','working'),('working','new'),('working','closed'),('closed','working'))
   then return false; end if;
 update private.site_inquiries set state=p_to,updated_at=clock_timestamp()
   where id=p_id and state=p_from and form in ('contact','order-text');
 return found;
end;
$$;
revoke all on function private.move_inquiry(uuid,text,text) from public,anon,authenticated,service_role;
create function public.inquiry_backlog() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
   'contacts',count(*) filter(where form='contact'),
   'orders',count(*) filter(where form='order-text'),
   'overdue',count(*) filter(where created_at<now()-interval '24 hours'))
 from private.site_inquiries where state in ('new','working')
$$;
revoke all on function public.inquiry_backlog() from public,anon,authenticated;
grant execute on function public.inquiry_backlog() to service_role;
commit;
