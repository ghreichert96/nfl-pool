begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users(id,email,raw_user_meta_data) values
 ('00000000-0000-0000-0000-000000009901','sd-one@example.test','{}'),
 ('00000000-0000-0000-0000-000000009902','sd-two@example.test','{}');
insert into public.profiles(id,display_name) values
 ('00000000-0000-0000-0000-000000009901','SD One'),
 ('00000000-0000-0000-0000-000000009902','SD Two');
insert into public.seasons(id,pool_id,year,status) overriding system value
select 990001,id,2097,'setup' from public.pools limit 1;
insert into public.pool_memberships(pool_id,user_id)
select pool_id,u from public.seasons cross join unnest(array[
 '00000000-0000-0000-0000-000000009901'::uuid,
 '00000000-0000-0000-0000-000000009902'::uuid]) u where id=990001;
insert into public.pool_entries(id,season_id,user_id,entry_code) overriding system value values
 (990001,990001,'00000000-0000-0000-0000-000000009901','SDO'),
 (990002,990001,'00000000-0000-0000-0000-000000009902','SDT');
insert into public.pool_weeks(id,season_id,week_number,label,lines_freeze_at,published_at,rolling_lines,sd_pick_count)
overriding system value values (990015,990001,15,'Week 15',now()-interval '1 day',now(),true,2);
insert into public.sd_contests(id,season_id,number,start_week,end_week,strike_limit,pot)
overriding system value values (990002,990001,2,8,18,2,225);
insert into public.sd_participants(contest_id,entry_id) values (990002,990001),(990002,990002);
insert into public.games(id,week_id,away_team,home_team,kickoff_at) overriding system value values
 (990011,990015,'BUF','MIA',now()+interval '2 hours'),
 (990012,990015,'KC','DEN',now()+interval '2 days'),
 (990013,990015,'SEA','SF',now()+interval '3 days');
insert into public.pool_lines(game_id,away_spread,total,source,frozen_at)
 select id,3,44,'consensus',now() from public.games where week_id=990015;
select ok((select bool_and(line_lock_at=kickoff_at-interval '1 hour') from games where week_id=990015),'each kickoff has an independent freeze');
update games set kickoff_at=now()+interval '1 hour' where id=990011;
update games set kickoff_at=now()+interval '4 days' where id=990013;
select is((select line_lock_at from games where id=990013),now()+interval '95 hours','reschedule moves an open lock');
select lives_ok($$select public.apply_odds_lines(990015,'[]',true)$$,'failed final pull keeps saved values');
select ok((select lines_frozen_at is null from pool_weeks where id=990015),'legacy finalize cannot lock remaining games');
select lives_ok($$select public.apply_odds_lines(990015,'[{"game_id":990011,"away_spread":4,"total":46},{"game_id":990012,"away_spread":5,"total":48}]')$$,'mixed slate can refresh');
select is((select total from pool_lines where game_id=990011),44::numeric,'at the deadline the saved total holds');
select is((select away_spread from pool_lines where game_id=990012),5::numeric,'later game remains open');
update pool_memberships set role='commissioner' where user_id='00000000-0000-0000-0000-000000009901';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000009901","role":"authenticated"}',true);
select lives_ok($$select public.edit_pregame_line(990011,false)$$,'commissioner can open correction mode');
select throws_ok($$select public.edit_pregame_line(990011,null,4,46,(select updated_at from pool_lines where game_id=990011))$$,'P0001','Lines for this game are frozen. Commissioner correction reason required.','a blank reason cannot change a frozen line');
select lives_ok($$select public.edit_pregame_line(990011,null,4,46,(select updated_at from pool_lines where game_id=990011),'Corrected stale total')$$,'reasoned correction accepted before kickoff');
reset role;
select ok(exists(select 1 from line_audit_events where game_id=990011 and was_frozen and note='Corrected stale total' and actor_id='00000000-0000-0000-0000-000000009901'),'correction records actor, frozen status and reason');
set local role authenticated;
select lives_ok($$select public.submit_weekly_picks(990001,990015,'[{"game_id":990011,"kind":"sudden_death","team":"BUF"}]')$$,'partial card allowed after line lock');
savepoint paired;
select lives_ok($$select public.submit_weekly_picks(990001,990015,'[{"game_id":990011,"kind":"sudden_death","team":"BUF"},{"game_id":990011,"kind":"sudden_death","team":"MIA"}]')$$,'opponents allowed');
reset role;
update games set kickoff_at=now()-interval '1 minute' where id=990011;
set local role authenticated;
select lives_ok($$select public.submit_weekly_picks(990001,990015,'[]')$$,'resubmit after paired kickoff');
select is((select sd_count from public.week_pick_counts(990015) where entry_id=990001),2,'both teams stay locked');
reset role;
update games set away_score=20,home_score=10,status='final',kickoff_at=now()-interval '1 hour' where week_id=990015;
select is(private.sd_contest_state(990002,16)->'strikes'->>'990001','1','opponents cost one strike');
update games set away_score=10 where id=990011;
select is(private.sd_contest_state(990002,16)->'strikes'->>'990001','0','tied opponents cost no strikes');
rollback to paired;
select throws_ok($$select public.submit_weekly_picks(990001,990015,'[{"game_id":990011,"kind":"sudden_death","team":"BUF"},{"game_id":990011,"kind":"sudden_death","team":"BUF"}]')$$,'P0001','Duplicate picks are not allowed','duplicate team rejected');
reset role;
update games set kickoff_at=now()-interval '1 minute' where id=990011;
set local role authenticated;
select throws_ok($$select public.edit_pregame_line(990011,null,3,45,(select updated_at from pool_lines where game_id=990011),'Too late')$$,'P0001','Line edits close at kickoff','commissioner cannot edit after kickoff');
select lives_ok($$select public.submit_weekly_picks(990001,990015,'[{"game_id":990012,"kind":"sudden_death","team":"KC"}]')$$,'add second game independently');
select is((select sd_count from public.week_pick_counts(990015) where entry_id=990001),2,'locked first pick survives the revision');
select throws_ok($$select public.submit_weekly_picks(990001,990015,'[{"game_id":990012,"kind":"sudden_death","team":"KC"},{"game_id":990013,"kind":"sudden_death","team":"SEA"}]')$$,'P0001','Pick limits exceeded','locked plus two more rejected');
reset role;
update games set away_score=20,home_score=10,status='final',kickoff_at=now()-interval '1 hour' where week_id=990015;
select is(private.sd_contest_state(990002,16)->'strikes','{"990001":0,"990002":2}'::jsonb,'two wins and two omissions');
update games set away_score=5 where id=990012;
select is(private.sd_contest_state(990002,16)->'strikes','{"990001":1,"990002":2}'::jsonb,'one loss costs one strike');
update games set away_score=5 where id=990011;
select is(private.sd_contest_state(990002,16)->'strikes','{"990001":0,"990002":0}'::jsonb,'everyone survives a field wipeout');
select * from finish();
rollback;
