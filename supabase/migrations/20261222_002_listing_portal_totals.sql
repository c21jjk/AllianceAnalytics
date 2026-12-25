-- One aggregated row per listing + portal. Replaces a raw-row read that was
-- silently cut off at PostgREST's 1,000-row limit.
create or replace function public.listing_portal_totals(p_mls text[], p_since date[])
returns table (mls_number text, since date, portal_name text, views bigint, saves bigint, first_date date, last_date date)
language sql stable set search_path = public as $$
  with wanted as (
    select distinct w.mls, w.since from unnest(p_mls, p_since) as w(mls, since)
  )
  select w.mls, w.since, u.portal_name,
         coalesce(sum(u.views),0)::bigint, coalesce(sum(u.favorites),0)::bigint,
         min(u.metric_date), max(u.metric_date)
  from wanted w
  join v_listing_portal_metrics_unified u on u.mls_number = w.mls and u.metric_date >= w.since
  group by 1,2,3
$$;
revoke all on function public.listing_portal_totals(text[], date[]) from public, anon, authenticated;
grant execute on function public.listing_portal_totals(text[], date[]) to service_role;
