-- Only send the previous week's elimination data to the Grid server.
create function public.grid_prior_standings(target_season bigint, prior_week integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('standings', result->'standings', 'sdContests', result->'sdContests')
  from (
    select c.payload->'results'->(prior_week::text) as result
    from public.completed_standings c
    where c.season_id=target_season and c.fingerprint=(
      select public.completed_standings_state(target_season,false)->>'fingerprint'
    )
  ) as prior
  where result is not null
$$;
revoke all on function public.grid_prior_standings(bigint,integer) from public,anon,authenticated;
grant execute on function public.grid_prior_standings(bigint,integer) to service_role;
