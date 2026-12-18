-- SD is unique per submission/team via picks_distinct_sd_teams.
alter table public.picks drop constraint picks_submission_id_game_id_kind_key;
create unique index picks_one_per_game_kind on public.picks(submission_id, game_id, kind)
  where kind <> 'sudden_death';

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
    select count(*) <> count(distinct (pick.game_id, pick.kind, case when pick.kind = 'sudden_death' then pick.team end))
    from jsonb_to_recordset(new_picks) as pick(game_id bigint, kind text, team text)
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

create or replace function private.odds_job_mode(at_time timestamptz)
returns text language sql immutable set search_path='' as $$
  select case
    when extract(minute from et) >= 5 then null
    when extract(dow from et)=0 and extract(hour from et)=12 then 'initialize'
    when extract(hour from et) in (0,12) then 'refresh'
  end from (select at_time at time zone 'America/New_York' et) local_time;
$$;

-- The minute cron can enqueue each Eastern opening once. Failed pulls wait
-- for the next regular slot, including on overlapping Sunday slates.
create or replace function private.enqueue_odds() returns void
language plpgsql security definer set search_path='' as $$
declare
  due_mode text := private.odds_job_mode(now());
  slot_id bigint;
  endpoint text;
  token text;
begin
  if due_mode is null or not (select odds_enabled from private.ingestion_settings) then return; end if;
  insert into public.odds_schedule_slots(expected_at,mode,attempts,last_attempt_at)
    values(date_trunc('hour',now(),'UTC'),due_mode,1,now())
    on conflict do nothing returning id into slot_id;
  if slot_id is null then return; end if;
  select decrypted_secret into endpoint from vault.decrypted_secrets where name='score_ingest_url';
  select decrypted_secret into token from vault.decrypted_secrets where name='score_cron_secret';
  if endpoint is null or token is null then
    update public.odds_schedule_slots set error_message='Scheduler configuration missing' where id=slot_id;
    return;
  end if;
  perform net.http_post(url:=endpoint||'/api/cron/odds?slot='||slot_id,
    headers:=jsonb_build_object('Authorization','Bearer '||token,'Content-Type','application/json'),
    body:='{}'::jsonb,timeout_milliseconds:=60000);
end;
$$;

create or replace function public.claim_odds_slot(target_slot_id bigint)
returns setof public.odds_schedule_slots language sql security invoker set search_path='' as $$
  update public.odds_schedule_slots set claimed_attempt=attempts
  where id=target_slot_id and completed_at is null and claimed_attempt=0 and attempts>0
    and expected_at<=now() and expected_at>now()-interval '5 minutes'
  returning *;
$$;
