-- Preserve the existing newest-first admin order within each material type.
alter table public.documents add column order_index integer not null default 0;
alter table public.revision_notes add column order_index integer not null default 0;
do $$
declare t text;
begin
  foreach t in array array['documents','revision_notes'] loop
    execute format('update public.%1$I a set order_index = b.pos from (
      select id, row_number() over (partition by grade_id, chapter_id order by created_at desc, id) - 1 as pos
      from public.%1$I) b where a.id = b.id', t);
  end loop;
end $$;

-- Save one complete sibling list atomically. RLS and MFA still apply.
create function public.save_tuition_order(kind text, grade uuid, chapter uuid, ids uuid[])
returns void language plpgsql security invoker set search_path = public, pg_temp as $$
declare affected integer;
begin
  if not public.is_admin() then raise insufficient_privilege; end if;
  if kind is null or kind not in ('videos','documents','revision_notes') or coalesce(cardinality(ids),0) < 2
    then raise exception 'Invalid content list'; end if;
  execute format('update public.%1$I a set order_index = b.pos - 1
    from unnest($1) with ordinality b(id,pos)
    where a.id = b.id and a.grade_id = $2 and a.chapter_id is not distinct from $3
    and cardinality($1) = (select count(*) from public.%1$I
      where grade_id = $2 and chapter_id is not distinct from $3)', kind)
    using ids, grade, chapter;
  get diagnostics affected = row_count;
  if affected <> cardinality(ids) then raise exception 'Content changed, reload the chapter'; end if;
end $$;
revoke execute on function public.save_tuition_order(text,uuid,uuid,uuid[]) from public, anon;
grant execute on function public.save_tuition_order(text,uuid,uuid,uuid[]) to authenticated;

-- Expose counts only, independent of the viewer's subscription. Live-only
-- resources are not part of the recorded course catalogue.
create view public.tuition_counts with (security_invoker = false) as
select grade_id, chapter_id, grouping(chapter_id) = 1 as grade_total,
  count(*) filter (where kind = 'video') as videos,
  count(*) filter (where kind = 'document') as documents,
  count(*) filter (where kind = 'note') as notes
from (
  select grade_id, chapter_id, 'video' as kind from public.videos where is_published
  union all select grade_id, chapter_id, 'document' from public.documents where is_published
  union all select grade_id, chapter_id, 'note' from public.revision_notes where is_published
) materials
group by grouping sets ((grade_id),(grade_id, chapter_id));
revoke all on public.tuition_counts from public, anon, authenticated;
grant select on public.tuition_counts to anon, authenticated;

create or replace view public.videos_catalogue with (security_invoker = false) as
select id, title, description, grade_id, chapter_id, thumbnail_url, price,
       is_free, is_demo, duration_minutes, is_published, is_published_for_live, created_at, order_index
from public.videos where is_published or is_published_for_live;
