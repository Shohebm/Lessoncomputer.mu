-- A replacement checkout must be created by the verified server route.
alter table public.mips_orders add column renewal_for uuid;
create policy "Server creates replacement checkouts" on public.mips_orders
  as restrictive for insert to authenticated, anon with check (renewal_for is null);
create unique index one_pending_replacement on public.mips_orders(student_id)
  where renewal_for is not null and status = 'pending';

-- Serialize checkout creation against the billing job and other purchases.
create function public.guard_price_renewal() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.status <> 'pending' or new.order_type = 'video' then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.student_id::text, 0));
  if exists (
    select 1 from mips_orders o where o.student_id = new.student_id
      and o.package_ids && new.package_ids
      and (o.renewal_for is not null or new.renewal_for is not null)
      and (o.status in ('pending','paid') or o.metadata->>'outcomeUnknown' = 'true')
  ) then
    raise unique_violation using message = 'Month already reserved';
  end if;
  if new.renewal_for is not null and not exists (
    select 1 from student_subscriptions s
    join student_payment_tokens t on t.student_id = s.student_id
    join subscription_packages p on p.id = s.package_id
    join subscription_packages target on target.id = new.package_ids[1]::uuid and target.grade_id = p.grade_id
    join grades g on g.id = target.grade_id
    where s.id = new.renewal_for and s.student_id = new.student_id and s.is_recurring and s.status = 'active'
      and t.is_active and t.updated_at = (new.metadata->>'tokenVersion')::timestamptz
      and t.max_amount < new.amount and new.amount = g.live_subscription_price
      and target.is_active and not target.is_archived and target.package_type = 'live_month'
      and not exists (select from student_subscriptions x where x.student_id = s.student_id
                      and x.package_id = target.id and x.status = 'active')
  ) then raise exception 'Renewal changed'; end if;
  return new;
end $$;
create trigger reserve_renewal before insert on public.mips_orders
  for each row execute function public.guard_price_renewal();

-- Only the authenticated MIPS callback (service role) can complete this transaction.
create function public.finish_price_renewal(
  order_uuid uuid, new_token text, last_four text, transaction_ref text, method text
) returns boolean language plpgsql set search_path = public, pg_temp as $$
declare
  o mips_orders%rowtype;
  start_date date;
  replace_card boolean;
begin
  select * into strict o from mips_orders where id = order_uuid and renewal_for is not null for update;
  if o.status = 'paid' then return false; end if;
  if o.status <> 'pending' or nullif(trim(new_token),'') is null then raise exception 'Invalid replacement'; end if;
  select make_date(year, month, 1) into strict start_date from subscription_packages
    where id = o.package_ids[1]::uuid and package_type = 'live_month';
  -- A cancellation or a newer card while checkout was open must win.
  perform 1 from student_subscriptions where id = o.renewal_for and student_id = o.student_id
    and is_recurring and status = 'active' for update;
  replace_card := found;
  if replace_card then
    update student_payment_tokens set id_token = new_token, max_amount = o.amount,
      currency = o.currency, card_last_four_digit = last_four, source_order_id = o.id, updated_at = now()
      where student_id = o.student_id and is_active and updated_at = (o.metadata->>'tokenVersion')::timestamptz;
    replace_card := found;
  end if;
  if replace_card then
    update student_subscriptions set is_recurring = false, updated_at = now() where id = o.renewal_for;
  end if;
  insert into student_subscriptions(student_id, package_id, subscription_type, is_recurring, status, valid_from, valid_until)
    values (o.student_id, o.package_ids[1]::uuid, 'live', replace_card, 'active', start_date,
            (start_date + interval '1 month - 1 day')::date)
    on conflict (student_id, package_id) do update set status = 'active', is_recurring = excluded.is_recurring,
      valid_from = excluded.valid_from, valid_until = excluded.valid_until, updated_at = now();
  update mips_orders set status = 'paid', updated_at = now(), is_recurring = replace_card,
    metadata = (metadata - 'checkoutUrl' - 'awaitingToken') || jsonb_build_object(
      'transaction_id', transaction_ref, 'payment_method', method, 'cardReplaced', replace_card)
    where id = o.id;
  return true;
end $$;
revoke all on function public.finish_price_renewal(uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.finish_price_renewal(uuid,text,text,text,text) to service_role;
