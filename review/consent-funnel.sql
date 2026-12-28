-- Internal snapshot for an authorized database operator. No addresses or identifiers in output.
-- One current request per email per source, grouped by request month in Indiana.
-- A person using two resources counts once in each. Do not add rows to estimate unique customers.
with cohorts as (
 select date_trunc('month',c.requested_at at time zone 'America/Indiana/Indianapolis')::date as month,
   c.source,c.confirmed_at is not null as confirmed,
   c.issued_at is null as unreserved,
   c.issued_at<=now()-interval '24 hours' and c.confirmed_at is null as expired,
   r.state, b.email is not null or coalesce(r.state='blocked',false) as suppressed
 from private.email_confirmations c
 left join private.consent_reviews r on r.email=c.email and r.source=c.source and r.requested_at=c.requested_at
 left join private.marketing_blocks b on b.email=c.email
)
select month,source,count(*) as requests,
 count(*) filter(where unreserved and not suppressed) as waiting_for_sender,
 count(*) filter(where expired and not suppressed) as expired_unconfirmed,
 count(*) filter(where confirmed) as confirmed,
 count(*) filter(where confirmed and state='done') as tag_verified_or_accepted,
 count(*) filter(where confirmed and state is distinct from 'done' and not suppressed) as needs_follow_up,
 count(*) filter(where suppressed) as currently_blocked,
 round(100.0*count(*) filter(where confirmed)/count(*),1) as confirmation_pct
from cohorts group by month,source order by month desc,source;
