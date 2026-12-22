-- ─────────────────────────────────────────────────────────────────────────────
-- 195 review — fixes to the ADMIN functions that existed before 195 (the
-- functions 195.7a/b/c created were fixed in their own, not yet applied,
-- migrations). Each section names its review finding.
--
--   #11  admin_mark_feedback keeps each report's previous status; admin_undo
--        puts it back (an "in progress" report came back "open").
--
-- Every function keeps admin_assert first, admin_log for writes,
-- search_path = public, pg_temp, and its grants (revoke from public, anon;
-- grant to authenticated). Idempotent. Verified by qa/supportToolsSql.mjs,
-- qa/adminRpcSql.mjs and qa/eventHistorySql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── #11 — the undo of "mark as handled" restores the status it had ──────────
create or replace function public.admin_mark_feedback(p_ids uuid[], p_seen boolean)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_ids    uuid[];
  v_audit  bigint;
  v_before jsonb;
begin
  perform public.admin_assert('write');
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 200 or p_seen is null then
    raise exception 'אפשר לסמן בין פנייה אחת ל־200 בבת אחת' using errcode = '22023';
  end if;
  -- Each row's status BEFORE, for the undo (195 review #11): seen is two
  -- states, status three — setting seen back turned "בטיפול" into "פתוח".
  select jsonb_object_agg(f.id::text, f.status) into v_before
    from public.feedback f where f.id = any (p_ids) and f.seen is distinct from p_seen;
  with u as (
    update public.feedback f set seen = p_seen
     where f.id = any (p_ids) and f.seen is distinct from p_seen
    returning f.id)
  select array_agg(id) into v_ids from u;

  if v_ids is not null then
    v_audit := public.admin_log('feedback.mark', 'feedback',
                 case when cardinality(v_ids) = 1 then v_ids[1]::text end,
                 jsonb_build_object('seen', not p_seen, 'status', coalesce(v_before, '{}'::jsonb)),
                 jsonb_build_object('seen', p_seen, 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids)), null);
  end if;
  return jsonb_build_object('count', coalesce(cardinality(v_ids), 0), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_mark_feedback(uuid[], boolean) from public, anon;
grant execute on function public.admin_mark_feedback(uuid[], boolean) to authenticated;

create or replace function public.admin_undo(p_audit_id bigint)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  a       public.admin_audit_log%rowtype;
  v_cur   jsonb;
  v_ids   uuid[];
  v_n     integer;
  v_audit bigint;
  k       text;
begin
  perform public.admin_assert('write');
  select * into a from public.admin_audit_log where id = p_audit_id for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if a.action not in ('ai_bonus.set', 'note.set', 'event_flag.set', 'caps.update', 'errors.mark', 'feedback.mark') then
    raise exception 'את הפעולה הזאת אי אפשר לבטל' using errcode = '22023';
  end if;
  if a.at < now() - interval '15 minutes' then
    return jsonb_build_object('conflict', true, 'reason', 'expired');
  end if;
  if exists (select 1 from public.admin_audit_log x
              where x.action = 'undo' and x.after ->> 'of' = a.id::text) then
    return jsonb_build_object('conflict', true, 'reason', 'already_undone');
  end if;

  if a.action = 'ai_bonus.set' then
    select jsonb_build_object('extra', b.extra, 'note', b.note) into v_cur
      from public.ai_event_bonus b where b.event_id = a.target_id::uuid for update;
    v_cur := coalesce(v_cur, jsonb_build_object('extra', 0, 'note', null));
    if (v_cur -> 'extra') is distinct from (a.after -> 'extra') then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if coalesce((a.before ->> 'extra')::int, 0) = 0 then
      delete from public.ai_event_bonus where event_id = a.target_id::uuid;
    else
      insert into public.ai_event_bonus (event_id, extra, note, created_at)
      values (a.target_id::uuid, (a.before ->> 'extra')::int, a.before ->> 'note', now())
      on conflict (event_id) do update set extra = excluded.extra, note = excluded.note, created_at = now();
    end if;

  elsif a.action = 'note.set' then
    select to_jsonb(n.body) into v_cur from public.admin_notes n
     where n.target_type = a.target_type and n.target_id = a.target_id::uuid for update;
    if coalesce(v_cur, 'null'::jsonb) is distinct from coalesce(a.after -> 'body', 'null'::jsonb) then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if a.before ->> 'body' is null then
      delete from public.admin_notes where target_type = a.target_type and target_id = a.target_id::uuid;
    else
      insert into public.admin_notes (target_type, target_id, body, updated_by, updated_at)
      values (a.target_type, a.target_id::uuid, a.before ->> 'body', auth.uid(), now())
      on conflict (target_type, target_id) do update
        set body = excluded.body, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
    end if;

  elsif a.action = 'event_flag.set' then
    select f.value into v_cur from public.event_flags f
     where f.event_id = a.target_id::uuid and f.key = a.after ->> 'key' for update;
    if coalesce(v_cur, 'null'::jsonb) is distinct from coalesce(a.after -> 'value', 'null'::jsonb) then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if coalesce(a.before -> 'value', 'null'::jsonb) = 'null'::jsonb then
      delete from public.event_flags where event_id = a.target_id::uuid and key = a.after ->> 'key';
    else
      insert into public.event_flags (event_id, key, value, set_by, set_at)
      values (a.target_id::uuid, a.after ->> 'key', a.before -> 'value', auth.uid(), now())
      on conflict (event_id, key) do update
        set value = excluded.value, set_by = excluded.set_by, set_at = excluded.set_at;
    end if;

  elsif a.action = 'caps.update' then
    select to_jsonb(s) into v_cur from public.app_settings s
     where s.id = '00000000-0000-0000-0000-000000000001' for update;
    for k in select jsonb_object_keys(a.after) loop
      if coalesce(v_cur -> k, 'null'::jsonb) is distinct from coalesce(a.after -> k, 'null'::jsonb) then
        return jsonb_build_object('conflict', true, 'reason', 'changed');
      end if;
    end loop;
    update public.app_settings set
      ai_daily_global_cap     = case when a.before ? 'ai_daily_global_cap' then (a.before ->> 'ai_daily_global_cap')::integer else ai_daily_global_cap end,
      ai_per_event_cap        = case when a.before ? 'ai_per_event_cap' then (a.before ->> 'ai_per_event_cap')::integer else ai_per_event_cap end,
      max_events_per_user     = case when a.before ? 'max_events_per_user' then (a.before ->> 'max_events_per_user')::integer else max_events_per_user end,
      max_event_payload_bytes = case when a.before ? 'max_event_payload_bytes' then (a.before ->> 'max_event_payload_bytes')::bigint else max_event_payload_bytes end,
      max_user_payload_bytes  = case when a.before ? 'max_user_payload_bytes' then (a.before ->> 'max_user_payload_bytes')::bigint else max_user_payload_bytes end,
      system_notes            = case when a.before ? 'system_notes' then a.before ->> 'system_notes' else system_notes end,
      updated_at              = now()
     where id = '00000000-0000-0000-0000-000000000001';

  elsif a.action in ('errors.mark', 'feedback.mark') then
    select array_agg(x::uuid) into v_ids from jsonb_array_elements_text(a.after -> 'ids') x;
    if a.action = 'errors.mark' then
      select count(*) into v_n from public.error_reports r
       where r.id = any (v_ids) and r.seen is distinct from (a.after ->> 'seen')::boolean;
    else
      select count(*) into v_n from public.feedback f
       where f.id = any (v_ids) and f.seen is distinct from (a.after ->> 'seen')::boolean;
    end if;
    if v_n > 0 then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if a.action = 'errors.mark' then
      update public.error_reports set seen = (a.before ->> 'seen')::boolean where id = any (v_ids);
    elsif jsonb_typeof(a.before -> 'status') = 'object' then
      -- 195 review #11: each report back to the status it HAD ("בטיפול"
      -- stayed "בטיפול"); seen follows through feedback_status_sync.
      update public.feedback f set status = a.before -> 'status' ->> f.id::text
       where f.id = any (v_ids) and a.before -> 'status' ? f.id::text;
    else
      update public.feedback set seen = (a.before ->> 'seen')::boolean where id = any (v_ids);
    end if;
  end if;

  v_audit := public.admin_log('undo', a.target_type, a.target_id, a.after,
               jsonb_build_object('of', a.id, 'action', a.action, 'restored', a.before), null);
  return jsonb_build_object('conflict', false, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_undo(bigint) from public, anon;
grant execute on function public.admin_undo(bigint) to authenticated;
