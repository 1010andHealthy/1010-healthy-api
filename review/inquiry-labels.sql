CREATE OR REPLACE FUNCTION public.record_site_inquiry(p_request uuid, p_form text, p_data jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
   or coalesce(p_data->>'topic','') not in ('general','product','order','partnership','other','start-help','shop-quiz-help'))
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
$function$
;
CREATE OR REPLACE FUNCTION inquiry_ops.queue(p_closed boolean DEFAULT false)
 RETURNS TABLE(request_id uuid, topic text, status text, received timestamp with time zone, mine boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare who uuid:=private.require_inquiry_operator();
begin
 return query select i.id,case i.data->>'topic'
 when 'start-help' then 'Starting Point quiz'
 when 'shop-quiz-help' then 'Shop quiz'
 when 'general' then 'Contact form'
 when 'product' then 'Contact form · Product'
 when 'order' then 'Contact form · Order'
 when 'partnership' then 'Contact form · Partnership'
 else 'Contact form · Other' end,i.state,i.created_at,coalesce(i.claimed_by=who,false)
 from private.site_inquiries i where i.form='contact' and
 ((p_closed and i.state='closed') or (not p_closed and i.state in ('new','working')))
 order by i.created_at,i.id;
end; $function$
;