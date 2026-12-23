-- =============================================================
-- 個人ごとの権限（2026-12-23）
--   🔴 開発用で確かめる → 本番に流す → 最後の確認が ✅ になってからデプロイ。
--      （新しいアプリは my_permissions() を呼ぶ。先にデプロイすると全画面が開かなくなる）
--
-- 設計：docs/billing-hierarchy-design.md §4
--   ロール（control / office / admin）はそのまま。ロール＝「最初に付く権限のセット」とし、
--   1人ずつ付け外しできるようにする（柴山：同じ管制でも人によって変えたい）。
--
-- 🔴 流した時点では、誰の権限も変わらない（初期値＝これまでのロールごとの範囲）。
-- 🔴 管理者は常に全部できる。ユーザー管理は管理者だけのまま（profiles の RLS は触らない）。
-- 🔴 ロールごとの初期値は permissions.default_roles の1か所だけに持つ。アプリ側に写しを作らない。
-- =============================================================

begin;

-- -------------------------------------------------------------
-- 1. 権限の種類と、ロールごとの初期値
-- -------------------------------------------------------------
create table public.permissions (
  key           text primary key,
  sort          smallint not null,
  -- この役割の人には最初から付く。admin は書かない（常に全部できるため）
  default_roles text[] not null default '{}'
                check (default_roles <@ array['control', 'office'])
);

comment on table public.permissions is
  '権限の種類とロールごとの初期値（2026-12-23）。画面に出す名前は src/lib/permissions.ts';

insert into public.permissions (key, sort, default_roles) values
  ('board',      10, array['control']),            -- 配置・休み・連絡
  ('sites',      20, array['control']),            -- 取引先・現場
  ('guards',     30, array['control']),            -- 隊員・NG
  ('import',     40, array['control']),            -- CSV の取り込み
  ('rates_view', 50, array['control', 'office']),  -- 単価を見る
  ('rates_edit', 60, array['office']);             -- 単価・請求情報

-- -------------------------------------------------------------
-- 2. 個人ごとの違い（初期値と違うものだけを持つ）
--   全部を写して持つと、あとで初期値を変えても誰にも効かなくなるため
-- -------------------------------------------------------------
create table public.profile_permissions (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  permission text not null references public.permissions (key) on delete cascade,
  allowed    boolean not null,          -- true＝足した／false＝外した
  created_at timestamptz not null default now(),
  primary key (profile_id, permission)
);

comment on table public.profile_permissions is
  'ロールの初期値から変えた権限だけ（2026-12-23）。行が無ければロールの初期値';

-- -------------------------------------------------------------
-- 3. 判定する関数
-- -------------------------------------------------------------
create or replace function public.has_permission(p_key text)
  returns boolean
  language sql
  security definer
  stable
  set search_path = public
as $$
  select coalesce((
    select pr.role = 'admin'
           or coalesce(pp.allowed, pr.role = any (pm.default_roles))
      from public.profiles pr
      join public.permissions pm on pm.key = p_key
      left join public.profile_permissions pp
        on pp.profile_id = pr.id and pp.permission = pm.key
     where pr.id = (select auth.uid()) and pr.is_active
  ), false);
$$;

-- アプリが画面の出し分けと関門に使う。ログイン中の人が持つ権限の一覧
create or replace function public.my_permissions()
  returns text[]
  language sql
  security definer
  stable
  set search_path = public
as $$
  select coalesce(array_agg(key order by sort), '{}')
    from public.permissions
   where public.has_permission(key);
$$;

-- 単価は呼び出し元（ポリシー・関数）が多いので、名前はそのままで中身だけ変える
create or replace function public.can_view_rates()
  returns boolean
  language sql
  security definer
  stable
  set search_path = public
as $$
  select public.has_permission('rates_view') or public.has_permission('rates_edit');
$$;

create or replace function public.can_edit_rates()
  returns boolean
  language sql
  security definer
  stable
  set search_path = public
as $$
  select public.has_permission('rates_edit');
$$;

-- -------------------------------------------------------------
-- 4. 個人の権限を保存する（管理者だけ。security invoker ＝ 下の RLS が効く）
--   チェックの付いた権限を渡すと、初期値と違うものだけを残す。1回の呼び出しで入れ替わる
-- -------------------------------------------------------------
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
  if 'rates_edit' = any (v_allowed) then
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

-- ロールを変えたら、個人の違いは消して新しいロールの初期値から始める
create or replace function public.reset_permissions_on_role_change()
  returns trigger
  language plpgsql
  security definer
  set search_path = public
as $$
begin
  delete from public.profile_permissions where profile_id = new.id;
  return null;
end;
$$;

create trigger profiles_reset_permissions
  after update of role on public.profiles
  for each row
  when (old.role is distinct from new.role)
  execute function public.reset_permissions_on_role_change();

-- -------------------------------------------------------------
-- 5. 現場まわりの2つの穴
-- -------------------------------------------------------------
-- (a) 現場の管轄を変えると、今日以降の枠へ写す（20260924000000）。
--   これまでは押した人の権限で動いていた。現場は直せるが配置は直せない人が変えると、
--   RLS に弾かれて**エラーも出ずに枠だけ古い管轄のまま残る** → 定義者の権限で写す
alter function public.sites_propagate_jurisdiction() security definer;

-- (b) 配置ボードの現場の並べ替え。並び順だけは、現場マスタを直せない人でも配置の権限で変えられる
create or replace function public.set_site_board_order(p_site_ids uuid[], p_orders integer[])
  returns integer
  language plpgsql
  security definer
  set search_path = public
as $$
declare
  n integer;
begin
  if not public.has_permission('board') then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  update public.sites s
     set board_order = x.ord
    from unnest(p_site_ids, p_orders) as x (id, ord)
   where s.id = x.id;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- -------------------------------------------------------------
-- 6. 書き込みのポリシーを、can_edit() 1本から権限ごとに分ける（閲覧は変えない）
--   🔴 関数は (select …) で包む（20261005000000_rls_initplan.sql）
-- -------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select * from (values
      -- 配置・休み・連絡
      ('shifts',                       '(select public.has_permission(''board''))'),
      ('assignments',                  '(select public.has_permission(''board''))'),
      ('message_templates',            '(select public.has_permission(''board''))'),
      ('notices',                      '(select public.has_permission(''board''))'),
      ('notice_targets',               '(select public.has_permission(''board''))'),
      -- 取引先・現場（取り込みでも書く）
      ('customers',                    '(select public.has_permission(''sites'')) or (select public.has_permission(''import''))'),
      ('site_required_qualifications', '(select public.has_permission(''sites''))'),
      -- 隊員・NG（隊員は取り込みでも書く）
      ('guards',                       '(select public.has_permission(''guards'')) or (select public.has_permission(''import''))'),
      ('guard_contacts',               '(select public.has_permission(''guards''))'),
      ('guard_qualifications',         '(select public.has_permission(''guards''))'),
      ('qualifications',               '(select public.has_permission(''guards''))'),
      ('companies',                    '(select public.has_permission(''guards''))'),
      ('ng_entries',                   '(select public.has_permission(''guards''))'),
      -- 取り込みだけが書く
      ('duty_codes',                   '(select public.has_permission(''import''))'),
      ('jurisdictions',                '(select public.has_permission(''import''))'),
      ('departments',                  '(select public.has_permission(''import''))')
    ) as t (tbl, cond)
  loop
    execute format('alter policy %I on public.%I using (%s) with check (%s)',
                   r.tbl || '_write', r.tbl, r.cond, r.cond);
  end loop;
end $$;

-- 確認の記録。「自分の名前でしか残せない」は変えない
alter policy board_reviews_write on public.board_reviews
  using ((select public.has_permission('board')))
  with check ((select public.has_permission('board')) and reviewed_by = (select auth.uid()));

-- 現場。🔴 新しい現場は配置の権限だけでも作れる（配置ボードの［現場を追加］。
--   急いでいるときに手が止まらないように、という 2026-09-07 の決定を守る）
alter policy sites_insert on public.sites
  with check ((select public.has_permission('board')) or (select public.has_permission('sites'))
              or (select public.has_permission('import')));
alter policy sites_update on public.sites
  using ((select public.has_permission('sites')))
  with check ((select public.has_permission('sites')));
alter policy sites_delete on public.sites
  using ((select public.has_permission('sites')));

-- 🔴 これが通れば、can_edit() を使うポリシーは1本も残っていない（残っていれば失敗して全部戻る）
drop function public.can_edit();

-- -------------------------------------------------------------
-- 7. 新しい2表の RLS
-- -------------------------------------------------------------
alter table public.permissions enable row level security;
create policy permissions_select on public.permissions
  for select to authenticated using ((select public.is_staff()));
-- 書き込みのポリシーは作らない（初期値を変えるのはマイグレーションだけ）

alter table public.profile_permissions enable row level security;
create policy profile_permissions_select on public.profile_permissions
  for select to authenticated
  using (profile_id = (select auth.uid()) or (select public.is_admin()));
create policy profile_permissions_write on public.profile_permissions
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

commit;

-- -------------------------------------------------------------
-- 確認（最後の1行だけが表示される。判定が ✅ ならデプロイしてよい）
-- -------------------------------------------------------------
select case
         when (select count(*) from public.permissions) = 6
          and (select count(*) from public.profile_permissions) = 0
          and to_regprocedure('public.can_edit()') is null
          and to_regprocedure('public.my_permissions()') is not null
          and (select count(*) from pg_policies
                where schemaname = 'public'
                  and coalesce(qual, '') || coalesce(with_check, '') like '%has_permission%') = 20
         then '✅ 適用できました'
         else '🔴 そろっていません。デプロイしないでください'
       end as 判定,
       (select count(*) from public.permissions)         as 権限の種類,
       (select count(*) from public.profile_permissions) as 個人の違い,
       (select count(*) from pg_policies
         where schemaname = 'public'
           and coalesce(qual, '') || coalesce(with_check, '') like '%has_permission%') as 書き換えたポリシー;
