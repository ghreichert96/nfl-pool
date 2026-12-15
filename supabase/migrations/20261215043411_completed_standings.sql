-- Derived data only. Clients must go through the authenticated app.
create table public.completed_standings (
  season_id bigint primary key references public.seasons(id) on delete cascade,
  fingerprint text not null,
  payload jsonb not null,
  built_at timestamptz not null default now()
);
alter table public.completed_standings enable row level security;
revoke all on public.completed_standings from public, anon, authenticated;
grant select, insert, update on public.completed_standings to service_role;

-- Read the inputs and matching snapshot in one MVCC snapshot. No invalidation
-- triggers on the score or pick write paths. Stop at the first unfinished week.
create function public.completed_standings_state(target_season bigint, with_payload boolean default true)
returns jsonb language sql stable security invoker set search_path = '' as $$
with weeks as (
  select w.id, w.week_number,
    bool_and(count(g.id)>0 and coalesce(bool_and(g.status='final' and g.kickoff_at<=now()
      and g.away_score is not null and g.home_score is not null),false))
      over(order by w.week_number) as done
  from public.pool_weeks w left join public.games g on g.week_id=w.id
  where w.season_id=target_season and w.published_at is not null
  group by w.id,w.week_number
), finished as (select * from weeks where done),
latest as (
  select distinct on (s.entry_id,s.week_id) s.id,s.entry_id,s.week_id
  from public.weekly_submissions s join finished w on w.id=s.week_id
  order by s.entry_id,s.week_id,s.revision desc
), signature as (
  select max(week_number) as through_week, md5(jsonb_build_array(
    'v1', jsonb_agg(f order by f.week_number),
    (select jsonb_agg(array[e.id::text,e.entry_code] order by e.id) from public.pool_entries e where e.season_id=target_season),
    (select jsonb_agg(jsonb_build_array(g.id,g.week_id,g.away_team,g.home_team,g.kickoff_at,g.away_score,g.home_score,l.away_spread,l.total) order by g.id)
      from public.games g join finished w on w.id=g.week_id left join public.pool_lines l on l.game_id=g.id),
    (select jsonb_agg(jsonb_build_array(s.entry_id,s.week_id,p) order by p.id) from latest s join public.picks p on p.submission_id=s.id),
    (select jsonb_agg(p order by p.rank) from public.payout_schedules p where p.season_id=target_season),
    (select jsonb_build_array(s.sd_pot,s.ud_pot) from public.seasons s where s.id=target_season),
    (select jsonb_agg(jsonb_build_array(c,p) order by c.id,p.entry_id) from public.sd_contests c
      left join public.sd_participants p on p.contest_id=c.id where c.season_id=target_season)
  )::text) as fingerprint from finished f
)
select jsonb_build_object('through',s.through_week,'fingerprint',s.fingerprint,
  'ready',c.season_id is not null,'payload',case when with_payload then c.payload end)
from signature s left join public.completed_standings c
  on c.season_id=target_season and c.fingerprint=s.fingerprint
$$;
revoke all on function public.completed_standings_state(bigint,boolean) from public,anon,authenticated;
grant execute on function public.completed_standings_state(bigint,boolean) to service_role;
