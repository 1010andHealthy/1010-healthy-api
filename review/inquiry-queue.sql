-- Read only. Private operator summary for unhandled service requests.
select id,form,state,created_at at time zone 'America/Indiana/Indianapolis' as received_local,
  data->>'topic' as topic, data->>'fulfillment' as fulfillment,
  now()-created_at as age
from private.site_inquiries
where state in ('new','working')
order by created_at,id;
