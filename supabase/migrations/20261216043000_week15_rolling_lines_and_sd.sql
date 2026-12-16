-- Keep lines_freeze_at as the calendar anchor for week selection and provider windows.
alter table public.pool_weeks
  add column rolling_lines boolean not null default false,
  add column sd_pick_count smallint not null default 1 check (sd_pick_count in (1,2));

create function private.week15_defaults() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.week_number between 15 and 18 and exists (
    select 1 from public.seasons s join public.pools p on p.id=s.pool_id
    where s.id=new.season_id and s.year=2026 and p.slug='hppp'
  ) then
    new.rolling_lines:=true;
    new.sd_pick_count:=2;
  end if;
  return new;
end $$;
revoke all on function private.week15_defaults() from public,anon,authenticated;
create trigger week15_defaults before insert on public.pool_weeks
for each row execute function private.week15_defaults();

update public.pool_weeks w set rolling_lines=true,sd_pick_count=2
from public.seasons s join public.pools p on p.id=s.pool_id
where s.id=w.season_id and s.year=2026 and p.slug='hppp' and w.week_number between 15 and 18;

update public.games g set line_lock_at=g.kickoff_at-interval '1 hour'
from public.pool_weeks w where w.id=g.week_id and w.rolling_lines and g.line_lock_at>now();

create or replace function private.set_game_line_lock_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.line_lock_at <= clock_timestamp() then
    new.line_lock_at := old.line_lock_at;
    return new;
  end if;
  select least(case when not week.rolling_lines then week.lines_freeze_at end, new.kickoff_at - interval '1 hour')
  into new.line_lock_at
  from public.pool_weeks as week
  where week.id = new.week_id;
  return new;
end;
$$;


create or replace function private.refresh_week_game_line_locks()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not new.rolling_lines and old.lines_freeze_at is distinct from new.lines_freeze_at then
    update public.games
    set line_lock_at = least(new.lines_freeze_at, kickoff_at - interval '1 hour')
    where week_id = new.id and line_lock_at > now();
  end if;
  return new;
end;
$$;


create or replace function private.sd_contest_state(contest bigint,before_week integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c public.sd_contests%rowtype; strikes jsonb; deltas jsonb; w record; d record;
  all_exit boolean; active_count integer; closed_at integer;
begin
  select * into strict c from public.sd_contests where id=contest;
  select coalesce(jsonb_object_agg(entry_id::text,0),'{}'::jsonb) into strikes from public.sd_participants where contest_id=contest;
  for w in select pw.id,pw.week_number,pw.sd_pick_count from public.pool_weeks pw
    where pw.season_id=c.season_id and pw.week_number>=c.start_week
      and pw.week_number<=least(c.end_week,coalesce(c.completed_week,c.end_week)) and pw.week_number<before_week
      and pw.published_at is not null
      and exists(select 1 from public.games g where g.week_id=pw.id)
      and not exists(select 1 from public.games g where g.week_id=pw.id and g.status<>'final')
    order by pw.week_number
  loop
    -- Every win or tie fills one required slot without a strike.
    select jsonb_object_agg(sp.entry_id::text, greatest(0,w.sd_pick_count - (
      select count(*) from public.picks p join public.games g on g.id=p.game_id
      where p.submission_id=private.latest_submission_id(sp.entry_id,w.id)
        and p.kind='sudden_death' and p.sd_contest_id=contest
        and ((p.team=g.away_team and g.away_score>=g.home_score)
          or (p.team=g.home_team and g.home_score>=g.away_score))
    ))) into deltas from public.sd_participants sp
    where sp.contest_id=contest and (strikes->>sp.entry_id::text)::integer<c.strike_limit;
    select coalesce(bool_and((strikes->>key)::integer+value::integer>=c.strike_limit),false) into all_exit from jsonb_each_text(deltas);
    if not all_exit then
      for d in select * from jsonb_each_text(deltas) loop
        strikes:=jsonb_set(strikes,array[d.key],to_jsonb(least(c.strike_limit,(strikes->>d.key)::integer+d.value::integer)));
      end loop;
    end if;
    select count(*) into active_count from jsonb_each_text(strikes) where value::integer<c.strike_limit;
    if active_count=1 or w.week_number=coalesce(c.completed_week,c.end_week) then closed_at:=w.week_number; exit; end if;
  end loop;
  return jsonb_build_object('strikes',strikes,'completedWeek',closed_at);
end $$;

create or replace function private.prevent_eliminated_sd_pick()
returns trigger language plpgsql security definer set search_path='' as $$
declare entry_id bigint; pick_week_id bigint; eligibility jsonb; expected bigint;
begin
  if new.kind<>'sudden_death' then
    if new.sd_contest_id is not null then raise exception 'Only SD picks have a contest'; end if;
    return new;
  end if;
  select s.entry_id,s.week_id into entry_id,pick_week_id from public.weekly_submissions s where s.id=new.submission_id;
  eligibility:=private.sd_eligibility(entry_id,pick_week_id);
  if (eligibility->>'unavailable')::boolean then raise exception 'Sudden Death entry is eliminated'; end if;
  expected:=(eligibility->>'contestId')::bigint;
  if new.sd_contest_id is not null and new.sd_contest_id is distinct from expected then raise exception 'SD contest does not match this week'; end if;
  new.sd_contest_id:=expected;
  if not exists(select 1 from public.games g where g.id=new.game_id and g.week_id=pick_week_id and new.team in (g.away_team,g.home_team)) then raise exception 'SD game does not match this week'; end if;
  if eligibility->'usedTeams' ? new.team then raise exception 'SD team has already been used in this contest'; end if;
  perform 1 from public.weekly_submissions where id=new.submission_id for update;
  if (select count(*) from public.picks p where p.submission_id=new.submission_id
      and p.kind='sudden_death' and p.id is distinct from new.id)
      >= (select sd_pick_count from public.pool_weeks where id=pick_week_id) then
    raise exception 'Pick limits exceeded';
  end if;
  return new;
end $$;
create unique index picks_distinct_sd_teams on public.picks(submission_id,team) where kind='sudden_death';

create or replace function public.submit_weekly_picks(
  target_entry_id bigint,
  target_week_id bigint,
  new_picks jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  latest_submission_id bigint;
  new_submission_id bigint;
  next_revision integer;
  sd_eliminated boolean;
  week_config public.pool_weeks%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required';
  end if;

  select week.* into week_config
  from public.pool_weeks as week
  join public.pool_entries as entry on entry.season_id = week.season_id
  where week.id = target_week_id
    and entry.id = target_entry_id
    and entry.user_id = (select auth.uid());

  if not found then
    raise exception 'Entry and week are not available to this user';
  end if;
  if jsonb_typeof(new_picks) <> 'array' or jsonb_array_length(new_picks) > 10 + week_config.sd_pick_count then
    raise exception 'Invalid pick payload';
  end if;

  perform pg_advisory_xact_lock(target_entry_id);
  if exists(select 1 from jsonb_array_elements(new_picks) p where p->>'kind'='sudden_death'
    and p ? 'sd_contest_id' and (p->>'sd_contest_id')::bigint is distinct from (private.sd_eligibility(target_entry_id,target_week_id)->>'contestId')::bigint) then
    raise exception 'SD contest changed. Reload your picks.';
  end if;
  sd_eliminated := private.sd_strikes_before_week(target_entry_id,target_week_id)>=2;
  if sd_eliminated and exists (
    select 1 from jsonb_array_elements(new_picks) p where p->>'kind'='sudden_death'
  ) then raise exception 'Sudden Death entry is eliminated'; end if;

  if exists (
    select 1
    from jsonb_to_recordset(new_picks) as pick(
      game_id bigint,
      kind text,
      team text,
      total_direction text,
      is_best_bet boolean
    )
    left join public.games as game
      on game.id = pick.game_id and game.week_id = target_week_id
    where game.id is null
      or pick.kind not in ('ats', 'total', 'sudden_death', 'underdog')
      or (pick.kind = 'total' and (
        pick.team is not null
        or pick.total_direction not in ('over', 'under')
        or coalesce(pick.is_best_bet, false)
      ))
      or (pick.kind <> 'total' and (
        pick.team not in (game.away_team, game.home_team)
        or pick.total_direction is not null
      ))
      or (coalesce(pick.is_best_bet, false) and pick.kind <> 'ats')
  ) then
    raise exception 'One or more picks are invalid';
  end if;

  if (
    select count(*) <> count(distinct (pick.game_id, pick.kind))
    from jsonb_to_recordset(new_picks) as pick(game_id bigint, kind text)
  ) then
    raise exception 'Duplicate picks are not allowed';
  end if;

  select submission.id into latest_submission_id
  from public.weekly_submissions as submission
  where submission.entry_id = target_entry_id
    and submission.week_id = target_week_id
  order by submission.revision desc
  limit 1;

  select coalesce(max(submission.revision), 0) + 1 into next_revision
  from public.weekly_submissions as submission
  where submission.entry_id = target_entry_id
    and submission.week_id = target_week_id;

  insert into public.weekly_submissions (entry_id, week_id, revision)
  values (target_entry_id, target_week_id, next_revision)
  returning id into new_submission_id;

  if latest_submission_id is not null then
    insert into public.picks (
      submission_id, game_id, kind, team, total_direction, is_best_bet
    )
    select
      new_submission_id, pick.game_id, pick.kind, pick.team,
      pick.total_direction, pick.is_best_bet
    from public.picks as pick
    join public.games as game on game.id = pick.game_id
    where pick.submission_id = latest_submission_id
      and game.kickoff_at <= now()
      and (not sd_eliminated or pick.kind<>'sudden_death');
  end if;

  insert into public.picks (
    submission_id, game_id, kind, team, total_direction, is_best_bet
  )
  select
    new_submission_id, pick.game_id, pick.kind, pick.team,
    pick.total_direction, coalesce(pick.is_best_bet, false)
  from jsonb_to_recordset(new_picks) as pick(
    game_id bigint,
    kind text,
    team text,
    total_direction text,
    is_best_bet boolean
  )
  join public.games as game
    on game.id = pick.game_id and game.week_id = target_week_id
  where game.kickoff_at > now();

  if (select count(*) from public.picks where submission_id = new_submission_id and kind = 'ats') > week_config.ats_pick_count
    or (select count(*) from public.picks where submission_id = new_submission_id and kind = 'total') > week_config.total_pick_count
    or (select count(*) from public.picks where submission_id = new_submission_id and kind = 'sudden_death') > week_config.sd_pick_count
    or (select count(*) from public.picks where submission_id = new_submission_id and kind = 'underdog') > 1
    or (not week_config.best_bet_enabled and exists (select 1 from public.picks where submission_id = new_submission_id and is_best_bet))
    or (not week_config.sudden_death_enabled and exists (select 1 from public.picks where submission_id = new_submission_id and kind = 'sudden_death'))
    or (not week_config.underdog_enabled and exists (select 1 from public.picks where submission_id = new_submission_id and kind = 'underdog'))
  then
    raise exception 'Pick limits exceeded';
  end if;

  return next_revision;
end;
$$;
drop function public.week_pick_counts(bigint);
drop function private.authorized_week_pick_counts(bigint);
-- Reveal category occupancy only. Team, game, direction, and kickoff stay private.
create function private.authorized_week_pick_counts(target_week_id bigint)
returns table(entry_id bigint, ats_count integer, total_count integer,
  has_best_bet boolean, has_underdog boolean, has_sudden_death boolean, sd_count integer)
language plpgsql stable security definer set search_path='' as $$
declare target_season bigint; target_pool bigint;
begin
  select w.season_id,s.pool_id into target_season,target_pool
  from public.pool_weeks w join public.seasons s on s.id=w.season_id
  where w.id=target_week_id and w.published_at is not null;
  if target_pool is null or (select auth.uid()) is null
    or not private.is_pool_member(target_pool) then
    raise exception 'Pool membership required';
  end if;
  return query
  select e.id, count(p.id) filter(where p.kind='ats')::integer,
    count(p.id) filter(where p.kind='total')::integer,
    coalesce(bool_or(p.kind='ats' and p.is_best_bet),false),
    coalesce(bool_or(p.kind='underdog'),false),
    coalesce(bool_or(p.kind='sudden_death'),false), count(p.id) filter(where p.kind='sudden_death')::integer
  from public.pool_entries e
  left join public.picks p on p.submission_id=private.latest_submission_id(e.id,target_week_id)
  where e.season_id=target_season
  group by e.id order by e.id;
end;
$$;
revoke all on function private.authorized_week_pick_counts(bigint) from public,anon,authenticated;
grant execute on function private.authorized_week_pick_counts(bigint) to authenticated;
create function public.week_pick_counts(target_week_id bigint)
returns table(entry_id bigint, ats_count integer, total_count integer,
  has_best_bet boolean, has_underdog boolean, has_sudden_death boolean, sd_count integer)
language sql stable security invoker set search_path='' as $$
  select * from private.authorized_week_pick_counts(target_week_id);
$$;
revoke all on function public.week_pick_counts(bigint) from public,anon,authenticated;
grant execute on function public.week_pick_counts(bigint) to authenticated;

create or replace function public.completed_standings_state(target_season bigint, with_payload boolean default true)
returns jsonb language sql stable security invoker set search_path = '' as $$
with weeks as (
  select w.id, w.week_number, w.sd_pick_count,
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

create or replace function private.guard_pool_line_deadline()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  lock_at timestamptz;
  manually_locked boolean;
  target_pool_id bigint;
begin
  select game.line_lock_at, season.pool_id, game.line_lock_override is true
  into lock_at, target_pool_id, manually_locked
  from public.games as game
  join public.pool_weeks as week on week.id = game.week_id
  join public.seasons as season on season.id = week.season_id
  where game.id = new.game_id;

  if exists (select 1 from public.games g join public.pool_weeks w on w.id=g.week_id
      where g.id=new.game_id and w.rolling_lines) then
    if exists(select 1 from public.games g where g.id=new.game_id
              and (g.status<>'scheduled' or g.kickoff_at<=clock_timestamp())) then
      raise exception 'Line edits close at kickoff';
    end if;
    if manually_locked or lock_at<=clock_timestamp() then
      if new.source is distinct from 'commissioner' or not coalesce(private.is_pool_commissioner(target_pool_id),false)
        or nullif(btrim(new.override_reason),'') is null
        or new.override_reason in ('Picks card line edit','Commissioner batch edit','Commissioner supplied missing line') then
        raise exception 'Lines for this game are frozen. Commissioner correction reason required.';
      end if;
    end if;
    return new;
  end if;
  if (manually_locked or lock_at <= now())
    and not (
      not manually_locked
      and
      coalesce(current_setting('app.final_odds_refresh', true), '') = 'on'
      and coalesce((select auth.jwt()->>'role'), '') = 'service_role'
      and exists (
        select 1 from public.games g join public.pool_weeks w on w.id = g.week_id
        where g.id = new.game_id and w.lines_frozen_at is null
          and g.line_lock_at = w.lines_freeze_at
          and g.kickoff_at - interval '1 hour' > now()
      )
    )
    and not (
      new.source = 'commissioner'
      and nullif(btrim(new.override_reason), '') is not null
      and (select private.is_pool_commissioner(target_pool_id))
    )
  then
    raise exception 'Lines for this game are frozen';
  end if;
  return new;
end;
$$;


create or replace function public.apply_odds_lines(target_week_id bigint, observations jsonb, final_pull boolean default false)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare w public.pool_weeks; g public.games; l public.pool_lines; o jsonb; sp numeric; tot numeric; sb text; tb text; st timestamptz; tt timestamptz; sf text; tf text; n integer:=0; u integer:=0; s integer:=0;
begin
 select * into strict w from public.pool_weeks where id=target_week_id for update;
 if w.rolling_lines then final_pull:=false; end if;
 if w.lines_frozen_at is not null then return jsonb_build_object('applied',0,'unchanged',0,'skipped',jsonb_array_length(observations)); end if;
 if final_pull and w.lines_freeze_at>now() then raise exception 'Final lock is not due'; end if;
 perform set_config('app.explicit_line_overrides','on',true);
 perform set_config('app.final_odds_refresh',case when final_pull then 'on' else 'off' end,true);
 for o in select * from jsonb_array_elements(observations) loop
  select * into g from public.games where id=(o->>'game_id')::bigint and week_id=target_week_id;
  if not found then raise exception 'Game outside requested week'; end if;
  if g.line_lock_override is true then s:=s+1; continue; end if;
  if g.line_lock_at<=clock_timestamp() and not(final_pull and g.line_lock_at=w.lines_freeze_at and g.kickoff_at-interval '1 hour'>now()) then s:=s+1; continue; end if;
  update public.games set odds_refresh_error=o->>'warning' where id=g.id;
  select * into l from public.pool_lines where game_id=g.id for update;
  sp:=l.away_spread; tot:=l.total; sb:=l.spread_book; tb:=l.total_book; st:=l.spread_observed_at; tt:=l.total_observed_at; sf:=l.spread_fallback; tf:=l.total_fallback;
  if not coalesce(l.spread_override,false) and o->>'away_spread' is not null and (st is null or (o->>'spread_observed_at')::timestamptz>=st) then
   sp:=(o->>'away_spread')::numeric; sb:=o->>'spread_book'; st:=(o->>'spread_observed_at')::timestamptz; sf:=o->>'spread_fallback';
  end if;
  if not coalesce(l.total_override,false) and o->>'total' is not null and (tt is null or (o->>'total_observed_at')::timestamptz>=tt) then
   tot:=(o->>'total')::numeric; tb:=o->>'total_book'; tt:=(o->>'total_observed_at')::timestamptz; tf:=o->>'total_fallback';
  end if;
  if sp is null or tot is null then s:=s+1; continue; end if;
  if sp is not distinct from l.away_spread and tot is not distinct from l.total then u:=u+1; else n:=n+1; end if;
  insert into public.pool_lines(game_id,away_spread,total,source,override_reason,frozen_at,spread_override,total_override,spread_book,total_book,spread_observed_at,total_observed_at,spread_fallback,total_fallback)
  values(g.id,sp,tot,case when coalesce(l.spread_override,false) or coalesce(l.total_override,false) then 'commissioner' else 'consensus' end,case when coalesce(l.spread_override,false) or coalesce(l.total_override,false) then 'Retained commissioner override' else null end,now(),coalesce(l.spread_override,false),coalesce(l.total_override,false),sb,tb,st,tt,sf,tf)
  on conflict(game_id) do update set away_spread=excluded.away_spread,total=excluded.total,source=excluded.source,override_reason=excluded.override_reason,spread_book=excluded.spread_book,total_book=excluded.total_book,spread_observed_at=excluded.spread_observed_at,total_observed_at=excluded.total_observed_at,spread_fallback=excluded.spread_fallback,total_fallback=excluded.total_fallback;
 end loop;
 perform set_config('app.final_odds_refresh','off',true);
 if final_pull then
  update public.games set odds_refresh_error='Final refresh unavailable; last saved lines locked. Review or correct manually.' where week_id=w.id and line_lock_override is not true and line_lock_at=w.lines_freeze_at and kickoff_at-interval '1 hour'>now() and not exists(select 1 from jsonb_array_elements(observations) as seen(value) where (seen.value->>'game_id')::bigint=games.id);
  update public.pool_weeks set lines_frozen_at=now(),lines_frozen_by=null where id=w.id;
  insert into public.line_audit_events(week_id,event_type,source,was_frozen,note) values(w.id,'freeze','system',false,'Final deadline: last saved lines retained where refresh unavailable');
 end if;
 return jsonb_build_object('applied',n,'unchanged',u,'skipped',s);
end; $$;


create or replace function public.finalize_week_odds(target_week_id bigint, consensus_lines jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target_week public.pool_weeks;
  changed integer;
begin
  select * into strict target_week from public.pool_weeks where id = target_week_id for update;
  if target_week.rolling_lines or target_week.lines_frozen_at is not null then return 0; end if;
  if target_week.lines_freeze_at > now() then raise exception 'Final refresh is not due'; end if;
  if exists (
    select 1 from public.games g
    where g.week_id = target_week_id and g.line_lock_at = target_week.lines_freeze_at and g.line_lock_override is not true
      and g.kickoff_at - interval '1 hour' > now()
      and not exists (
        select 1 from jsonb_to_recordset(consensus_lines) as l(game_id bigint, away_spread numeric, total numeric)
        where l.game_id = g.id and l.away_spread is not null and l.total is not null
      )
  ) then raise exception 'Final refresh is missing eligible game lines'; end if;
  perform set_config('app.final_odds_refresh', 'on', true);
  insert into public.pool_lines (game_id, away_spread, total, source,
    consensus_away_spread, consensus_total, override_reason, frozen_at)
  select g.id, l.away_spread, l.total, 'consensus', l.away_spread, l.total, null, now()
  from jsonb_to_recordset(consensus_lines) as l(game_id bigint, away_spread numeric, total numeric)
  join public.games g on g.id = l.game_id
  where g.week_id = target_week_id and g.line_lock_at = target_week.lines_freeze_at and g.line_lock_override is not true
    and g.kickoff_at - interval '1 hour' > now()
  on conflict (game_id) do update set away_spread = excluded.away_spread,
    total = excluded.total, source = excluded.source,
    consensus_away_spread = excluded.consensus_away_spread,
    consensus_total = excluded.consensus_total, override_reason = null, frozen_at = now();
  get diagnostics changed = row_count;
  perform set_config('app.final_odds_refresh', 'off', true);
  update public.pool_weeks set lines_frozen_at = now(), lines_frozen_by = null where id = target_week_id;
  insert into public.line_audit_events (week_id, event_type, source, was_frozen, note)
    values (target_week_id, 'freeze', 'system', false, 'Automatic final odds refresh and lock');
  return changed;
end;
$$;


create or replace function private.audit_pool_line_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_week_id bigint;
  frozen boolean;
begin
  select game.week_id,
         game.kickoff_at <= now() or (week.rolling_lines and game.line_lock_at <= now()) or coalesce(
           game.line_lock_override,
           week.lines_frozen_at is not null or game.line_lock_at <= now()
         )
  into target_week_id, frozen
  from public.games as game
  join public.pool_weeks as week on week.id = game.week_id
  where game.id = new.game_id;

  if tg_op = 'INSERT'
    or old.away_spread is distinct from new.away_spread
    or old.total is distinct from new.total
  then
    insert into public.line_audit_events (
      week_id, game_id, event_type, source,
      previous_away_spread, new_away_spread,
      previous_total, new_total, was_frozen, actor_id, note
    ) values (
      target_week_id, new.game_id, 'line_changed', new.source,
      case when tg_op = 'UPDATE' then old.away_spread end, new.away_spread,
      case when tg_op = 'UPDATE' then old.total end, new.total,
      frozen, (select auth.uid()), new.override_reason
    );
  end if;
  return new;
end;
$$;


drop function public.edit_pregame_line(bigint, boolean, numeric, numeric, timestamptz);
drop function private.edit_pregame_line(bigint, boolean, numeric, numeric, timestamptz);
create function private.edit_pregame_line(
  target_game_id bigint,
  should_lock boolean,
  new_spread numeric,
  new_total numeric,
  expected_updated_at timestamptz, correction_reason text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  w public.pool_weeks;
  g public.games;
  l public.pool_lines;
  currently_locked boolean;
begin
  if auth.uid() is null then raise exception 'Commissioner access required'; end if;

  select week.* into w
  from public.pool_weeks week
  join public.games game on game.week_id = week.id
  join public.seasons s on s.id = week.season_id
  where game.id = target_game_id and private.is_pool_commissioner(s.pool_id)
  for update of week;
  if not found then raise exception 'Commissioner access required'; end if;

  select * into strict g from public.games
  where id = target_game_id and week_id = w.id for update;

  select * into strict l from public.pool_lines
  where game_id = g.id for update;

  if w.published_at is null or g.status <> 'scheduled'
    or g.kickoff_at <= clock_timestamp() then
    raise exception 'Line edits close at kickoff';
  end if;

  currently_locked := coalesce(
    g.line_lock_override,
    w.lines_frozen_at is not null or g.line_lock_at <= clock_timestamp()
  );

  if should_lock is not null then
    if should_lock = currently_locked then return; end if;
    update public.games set line_lock_override = should_lock where id = g.id;
    insert into public.line_audit_events (
      week_id, game_id, event_type, source, was_frozen, actor_id, note
    ) values (
      w.id, g.id, case when should_lock then 'freeze' else 'unfreeze' end,
      'commissioner', currently_locked, auth.uid(), 'Picks card line lock'
    );
    return;
  end if;

  if currently_locked then raise exception 'Unlock the line before editing'; end if;
  if l.updated_at is distinct from expected_updated_at then
    raise exception 'Line changed. Reload before saving.';
  end if;
  if new_spread is null or new_total is null
    or new_spread not between -99 and 99 or new_total not between 0.5 and 999
    or mod(new_spread * 2, 1) <> 0 or mod(new_total * 2, 1) <> 0 then
    raise exception 'Enter a valid spread and total in half-point increments';
  end if;
  if (l.away_spread, l.total) is not distinct from (new_spread, new_total) then return; end if;

  update public.pool_lines
  set away_spread = new_spread,
      total = new_total,
      source = 'commissioner',
      override_reason = coalesce(nullif(btrim(correction_reason),''),'Picks card line edit'),
      frozen_at = now()
  where id = l.id;
end;
$$;

create function public.edit_pregame_line(
  target_game_id bigint,
  should_lock boolean default null,
  new_spread numeric default null,
  new_total numeric default null,
  expected_updated_at timestamptz default null, correction_reason text default null
) returns void
language sql security invoker set search_path = '' as $$
  select private.edit_pregame_line(target_game_id, should_lock, new_spread, new_total, expected_updated_at, correction_reason);
$$;

revoke all on function private.edit_pregame_line(bigint, boolean, numeric, numeric, timestamptz, text) from public, anon;
revoke all on function public.edit_pregame_line(bigint, boolean, numeric, numeric, timestamptz, text) from public, anon;
grant execute on function private.edit_pregame_line(bigint, boolean, numeric, numeric, timestamptz, text) to authenticated;
grant execute on function public.edit_pregame_line(bigint, boolean, numeric, numeric, timestamptz, text) to authenticated;

create or replace function public.save_line_batch(target_week_id bigint, edits jsonb) returns void language plpgsql security invoker set search_path='' as $$
declare p bigint; e jsonb; l public.pool_lines; g public.games;
begin
 select season.pool_id into p from public.pool_weeks w join public.seasons season on season.id=w.season_id where w.id=target_week_id for update of w;
 if auth.uid() is null or not private.is_pool_commissioner(p) then raise exception 'Commissioner access required'; end if;
 perform set_config('app.explicit_line_overrides','on',true);
 if jsonb_typeof(edits)<>'array' or jsonb_array_length(edits)>32 then raise exception 'Too many edits'; end if;
 for e in select * from jsonb_array_elements(edits) loop
  select * into strict g from public.games where id=(e->>'game_id')::bigint and week_id=target_week_id for update;
  select * into l from public.pool_lines where game_id=g.id for update;
  if l.updated_at is distinct from (e->>'updated_at')::timestamptz then raise exception 'Game % changed. Reload before saving.',g.id; end if;
  if e->>'away_spread' is null or e->>'total' is null or e->>'spread_override' is null or e->>'total_override' is null or (e->>'away_spread')::numeric not between -99 and 99 or (e->>'total')::numeric not between 0.5 and 999 or mod((e->>'away_spread')::numeric*2,1)<>0 or mod((e->>'total')::numeric*2,1)<>0 then raise exception 'Invalid line for game %',g.id; end if;
  if e->>'game_type' is null or e->>'game_type' not in ('tnf','sunday','snf','mnf','special','international') then raise exception 'Invalid game type'; end if;
  if l.id is null then
   insert into public.pool_lines(game_id,away_spread,total,spread_override,total_override,source,override_reason,frozen_at) values(g.id,(e->>'away_spread')::numeric,(e->>'total')::numeric,(e->>'spread_override')::boolean,(e->>'total_override')::boolean,'commissioner',coalesce(nullif(btrim(e->>'reason'),''),'Commissioner supplied missing line'),now());
  else
  update public.pool_lines set away_spread=(e->>'away_spread')::numeric,total=(e->>'total')::numeric,
    spread_override=(e->>'spread_override')::boolean,total_override=(e->>'total_override')::boolean,
    source='commissioner',override_reason=coalesce(nullif(btrim(e->>'reason'),''),'Commissioner batch edit'),frozen_at=now() where id=l.id;
  end if;
  update public.games set game_type=e->>'game_type',game_type_override=game_type_override or game_type is distinct from e->>'game_type' where id=g.id;
 end loop;
end; $$;

create or replace function private.enqueue_odds() returns void language plpgsql security definer set search_path='' as $$
declare due_mode text:=private.odds_job_mode(now()); slot public.odds_schedule_slots; endpoint text; token text;
begin
 if not (select odds_enabled from private.ingestion_settings) then return; end if;
 -- One pull per distinct deadline, two minutes early to allow provider latency.
 insert into public.odds_schedule_slots(expected_at,mode)
 select distinct date_trunc('minute',g.line_lock_at)-interval '2 minutes','refresh'
 from public.games g join public.pool_weeks w on w.id=g.week_id
 where w.rolling_lines and w.lines_frozen_at is null and g.line_lock_override is not true
   and g.line_lock_at>now() and g.line_lock_at<=now()+interval '2 minutes'
 on conflict do nothing;
 if exists (select 1 from public.pool_weeks w join public.games g on g.week_id=w.id
     where w.rolling_lines and w.lines_frozen_at is null and g.line_lock_at>now()
       and g.line_lock_at<now()+interval '7 days') then
   if due_mode='finalize' or (due_mode is null and extract(hour from now() at time zone 'America/New_York') in (2,12,20)) then
     due_mode:='refresh';
   end if;
 end if;
 if due_mode is not null then
  insert into public.odds_schedule_slots(expected_at,mode) values(date_trunc('hour',now()),due_mode) on conflict do nothing;
 end if;
 select decrypted_secret into endpoint from vault.decrypted_secrets where name='score_ingest_url';
 select decrypted_secret into token from vault.decrypted_secrets where name='score_cron_secret';
 if endpoint is null or token is null then update public.odds_schedule_slots set error_message='Scheduler configuration missing: score_ingest_url or score_cron_secret' where completed_at is null; return; end if;
 for slot in select * from public.odds_schedule_slots where completed_at is null and attempts<3 and expected_at>now()-interval '2 hours' and (last_attempt_at is null or last_attempt_at<now()-interval '5 minutes') for update skip locked loop
  perform net.http_post(url:=endpoint||'/api/cron/odds?slot='||slot.id,headers:=jsonb_build_object('Authorization','Bearer '||token,'Content-Type','application/json'),body:='{}'::jsonb,timeout_milliseconds:=60000);
  update public.odds_schedule_slots set attempts=attempts+1,last_attempt_at=now() where id=slot.id;
 end loop;
end; $$;
