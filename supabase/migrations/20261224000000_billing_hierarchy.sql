-- =============================================================
-- 請求先・工事件名と、現場へのひも付け（2026-12-24）
--   🔴 開発用で確かめる → 本番に流す → 最後の確認が ✅ になってからデプロイ。
--
-- 設計：docs/billing-hierarchy-design.md §1・§6
--   取引先 → 請求先（作業所・担当者）→ 工事件名 → 現場。間の2層は空でもよい。
--   現場は今までどおり取引先を直接指す（配置ボード・週表・18列は何も変わらない）。
--
-- 🔴 取引先名・工事件名の値はこのファイルに書かない（受領資料と同じ扱い）。
-- =============================================================

begin;

-- -------------------------------------------------------------
-- 1. 権限を1つ足す（初期値は事務）
--   付けると［単価を見る］も付く。見える範囲を単価と揃えるため
-- -------------------------------------------------------------
insert into public.permissions (key, sort, default_roles) values
  ('billing_edit', 70, array['office']);   -- 請求先・工事件名

-- 🔴 ［単価を見る］を個別に外してある事務の人には付けない。
--   初期値のまま付くと、下の can_view_rates() を通って単価がまた見えてしまう
insert into public.profile_permissions (profile_id, permission, allowed)
select pp.profile_id, 'billing_edit', false
  from public.profile_permissions pp
  join public.profiles pr on pr.id = pp.profile_id
 where pp.permission = 'rates_view' and not pp.allowed and pr.role = 'office';

create or replace function public.can_view_rates()
  returns boolean
  language sql
  security definer
  stable
  set search_path = public
as $$
  select public.has_permission('rates_view')
      or public.has_permission('rates_edit')
      or public.has_permission('billing_edit');
$$;

-- 20261223000000 と同じ。「直せるのに見られない」を防ぐ条件に billing_edit を足しただけ
create or replace function public.set_profile_permissions(p_profile_id uuid, p_allowed text[])
  returns void
  language plpgsql
  set search_path = public
as $$
declare
  v_role    text;
  v_allowed text[] := coalesce(p_allowed, '{}');
begin
  if not public.is_admin() then
    raise exception '権限がありません' using errcode = '42501';
  end if;

  select role into v_role from public.profiles where id = p_profile_id;
  if v_role is null then
    raise exception 'ユーザーが見つかりません' using errcode = 'P0002';
  end if;

  -- 直せるのに見られない、を作らない
  if v_allowed && array['rates_edit', 'billing_edit'] then
    v_allowed := v_allowed || 'rates_view'::text;
  end if;

  delete from public.profile_permissions where profile_id = p_profile_id;

  -- 管理者は常に全部できるので、違いを持たない
  if v_role <> 'admin' then
    insert into public.profile_permissions (profile_id, permission, allowed)
    select p_profile_id, pm.key, pm.key = any (v_allowed)
      from public.permissions pm
     where (pm.key = any (v_allowed)) <> (v_role = any (pm.default_roles));
  end if;
end;
$$;

-- -------------------------------------------------------------
-- 2. 請求先（請求書の送付先）
--   🔴 担当者の名前をここに写さない。単価画面の担当者（customer_contacts）を指す。
--      担当者が替わったら、請求先はそのままで contact_id を選び直す（12/24 柴山了承）
-- -------------------------------------------------------------
alter table public.customer_contacts
  add constraint customer_contacts_id_customer_key unique (id, customer_id);

create table public.billing_destinations (
  id                      uuid primary key default gen_random_uuid(),
  customer_id             uuid not null references public.customers (id),
  office_name             text check (btrim(office_name) <> ''),   -- 作業所名
  contact_id              uuid,                                    -- 担当者
  address                 text,       -- 送付先の住所
  -- 下の4つは、空なら取引先の値を使う
  closing_day             smallint check (closing_day between 1 and 31),   -- 31＝末日
  invoice_due_note        text,
  payment_note            text,
  uses_designated_invoice boolean,
  delivery_note           text,       -- 送り方（郵送・メールなど）
  note                    text,
  status                  text not null default 'active' check (status in ('active', 'inactive')),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  constraint billing_destinations_id_customer_key unique (id, customer_id),
  constraint billing_destinations_name_check check (office_name is not null or contact_id is not null),
  -- 別の取引先の担当者は選べない
  constraint billing_destinations_contact_customer_fkey
    foreign key (contact_id, customer_id) references public.customer_contacts (id, customer_id)
);

create index billing_destinations_customer_idx on public.billing_destinations (customer_id);

comment on table public.billing_destinations is
  '請求先（作業所・担当者）。請求書はこの単位で1枚。締日などが空なら取引先の値（2026-12-24）';

-- -------------------------------------------------------------
-- 3. 工事件名（請求書に載る名前）
-- -------------------------------------------------------------
create table public.work_titles (
  id              uuid primary key default gen_random_uuid(),
  customer_id     uuid not null references public.customers (id),
  destination_id  uuid,               -- 空＝請求先を分けない（取引先へ直接）
  name            text not null check (btrim(name) <> ''),
  note            text,
  status          text not null default 'active' check (status in ('active', 'inactive')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint work_titles_id_customer_key unique (id, customer_id),
  constraint work_titles_destination_customer_fkey
    foreign key (destination_id, customer_id) references public.billing_destinations (id, customer_id)
);

-- 同じ請求先に同じ件名を2つ作らせない（請求先が空どうしも重ねさせない）
create unique index work_titles_name_key
  on public.work_titles
     (customer_id, coalesce(destination_id, '00000000-0000-0000-0000-000000000000'::uuid), name);

comment on table public.work_titles is '工事件名（請求書に載る名前）。請求先は空でもよい（2026-12-24）';

-- -------------------------------------------------------------
-- 4. 現場のひも付け
--   ある日の請求の単位 ＝ その現場で effective_from ≤ その日 の最新の1行
--   工事件名を指せば請求先は件名から分かるので、両方は書かない（1事実1か所）
--   🔴 両方空の行＝「工事件名は不要（取引先へ直接）」と確かめた印。行が無い＝まだ決めていない
-- -------------------------------------------------------------
create table public.site_billing_links (
  id              uuid primary key default gen_random_uuid(),
  site_id         uuid not null,
  customer_id     uuid not null,
  work_title_id   uuid,
  destination_id  uuid,
  effective_from  date not null,       -- この稼働日の分から
  created_by      uuid references public.profiles (id) default auth.uid(),
  created_at      timestamptz not null default now(),
  constraint site_billing_links_one_target_check check (num_nonnulls(work_title_id, destination_id) <= 1),
  constraint site_billing_links_effective_key unique (site_id, effective_from),
  constraint site_billing_links_site_customer_fkey
    foreign key (site_id, customer_id) references public.sites (id, customer_id) on delete cascade,
  constraint site_billing_links_title_customer_fkey
    foreign key (work_title_id, customer_id) references public.work_titles (id, customer_id),
  constraint site_billing_links_destination_customer_fkey
    foreign key (destination_id, customer_id) references public.billing_destinations (id, customer_id)
);

create index site_billing_links_customer_idx on public.site_billing_links (customer_id);

comment on table public.site_billing_links is
  '現場 → 工事件名（または請求先）。effective_from の稼働日から。両方空＝工事件名は不要の印（2026-12-24）';

-- 現場の取引先を付け替えたら、前の取引先のひも付けは消す（12/24 柴山了承）
--   付け替えるのは管制で、この表を書く権限が無い → 定義者の権限で消す
--   外部キーの検査より前に消えるよう、before で動かす
create or replace function public.sites_clear_billing_links()
  returns trigger
  language plpgsql
  security definer
  set search_path = public
as $$
begin
  delete from public.site_billing_links where site_id = old.id;
  return new;
end;
$$;

create trigger sites_clear_billing_links_trg
  before update of customer_id on public.sites
  for each row
  when (old.customer_id is distinct from new.customer_id)
  execute function public.sites_clear_billing_links();

-- -------------------------------------------------------------
-- 5. 現場ごとの配置の期間（枠は月 1,600件ほど増えるので、DB で現場ごとに1行へ畳む）
-- -------------------------------------------------------------
create view public.site_work_span
with (security_invoker = true) as
select site_id,
       min(work_date) as first_work_date,
       max(work_date) as last_work_date
  from public.shifts
 group by site_id;

comment on view public.site_work_span is '現場ごとの最初と最後の配置日（2026-12-24）';

-- -------------------------------------------------------------
-- 6. 現場をまとめて付ける（security invoker ＝ 下の RLS が効く）
--   p_from が空なら「その現場の最初の配置日」から（配置が無ければ今日）。1件でも付かなければ全部戻る
-- -------------------------------------------------------------
create or replace function public.link_sites_to_billing(
  p_customer_id    uuid,
  p_site_ids       uuid[],
  p_work_title_id  uuid,
  p_destination_id uuid,
  p_from           date
)
  returns integer
  language plpgsql
  set search_path = public
as $$
declare
  n integer;
begin
  if not public.has_permission('billing_edit') then
    raise exception '権限がありません' using errcode = '42501';
  end if;

  insert into public.site_billing_links (site_id, customer_id, work_title_id, destination_id, effective_from)
  select s.id, s.customer_id, p_work_title_id, p_destination_id,
         coalesce(p_from, w.first_work_date, (now() at time zone 'Asia/Tokyo')::date)
    from public.sites s
    left join public.site_work_span w on w.site_id = s.id
   where s.id = any (p_site_ids) and s.customer_id = p_customer_id;
  get diagnostics n = row_count;

  if n = 0 or n <> (select count(distinct x) from unnest(p_site_ids) as x) then
    raise exception 'この取引先の現場ではないものが混ざっています' using errcode = 'P0002';
  end if;
  return n;
end;
$$;

-- -------------------------------------------------------------
-- 7. updated_at と RLS（見る＝単価と同じ範囲／書く＝billing_edit）
--   🔴 関数は (select …) で包む（20261005000000_rls_initplan.sql）
-- -------------------------------------------------------------
create trigger billing_destinations_touch before update on public.billing_destinations
  for each row execute function public.touch_updated_at();
create trigger work_titles_touch before update on public.work_titles
  for each row execute function public.touch_updated_at();

do $$
declare
  t text;
begin
  foreach t in array array['billing_destinations', 'work_titles', 'site_billing_links']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using ((select public.can_view_rates()))',
      t || '_select', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.has_permission(''billing_edit''))) with check ((select public.has_permission(''billing_edit'')))',
      t || '_write', t);
  end loop;
end;
$$;

commit;

-- -------------------------------------------------------------
-- 確認（最後の1行だけが表示される。判定が ✅ ならよい）
-- 🔴 このあと supabase/checks/rls-audit.sql も流す（✅ 1行）
-- -------------------------------------------------------------
with c as (
  select
    (select count(*) from pg_class k join pg_namespace n on n.oid = k.relnamespace
      where n.nspname = 'public' and k.relkind = 'r' and k.relrowsecurity
        and k.relname in ('billing_destinations', 'work_titles', 'site_billing_links')) as tables,
    (select count(*) from pg_policies
      where schemaname = 'public'
        and tablename in ('billing_destinations', 'work_titles', 'site_billing_links')) as policies,
    (select count(*) from public.permissions)                                           as perms,
    (select count(*) from pg_trigger where tgname = 'sites_clear_billing_links_trg')    as trg,
    (select count(*) from pg_class where relname = 'site_work_span'
        and 'security_invoker=true' = any (reloptions))                                 as views
)
select case when tables = 3 and policies = 6 and perms = 7 and trg = 1 and views = 1
            then '✅ 適用できました'
            else '🔴 そろっていません。デプロイしないでください' end as 判定,
       tables as 表, policies as ポリシー, perms as 権限の種類, trg as トリガー, views as ビュー
  from c;
