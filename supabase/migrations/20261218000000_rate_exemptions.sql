-- =============================================================
-- 単価を付けない取引先（2026-12-18）
--
-- 🔴 なぜ要るのか
--   取引先単価の［単価なし］タブは「配置があるのに単価が無い取引先」を出し、付け忘れを防ぐためのもの。
--   ただし社内の研修・内勤など、単価が要らない取引先もずっと出続けて邪魔になる（12/18 柴山）。
--   → 事務が「単価は付けない」と印を付けたら一覧から外す。［戻す］で外せる。
--
-- 🔴 印は customers の列にしない。得意先マスタは管制の表で、customers の書き込みは管制・管理者。
--   単価の側の表に置けば、単価と同じ範囲（見る：can_view_rates／書く：can_edit_rates）で閉じられる。
--
-- 🔴 一度付けたら［戻す］まで出さない。新しい案件が入っても出し直さない（12/18 柴山）。
--   後から単価を付ければ、印に関係なく［単価あり］に出る。
-- =============================================================

create table public.rate_exemptions (
  customer_id  uuid primary key references public.customers (id) on delete cascade,
  note         text,
  created_by   uuid references public.profiles (id) default auth.uid(),
  created_at   timestamptz not null default now(),
  constraint rate_exemptions_note_not_blank check (note is null or btrim(note) <> '')
);

comment on table public.rate_exemptions is
  '単価を付けない取引先（［単価なし］から外す印）。見る：can_view_rates／書く：can_edit_rates（2026-12-18）';

-- 🔴 関数は (select …) で包む（20261005000000_rls_initplan.sql）
alter table public.rate_exemptions enable row level security;

create policy rate_exemptions_select on public.rate_exemptions
  for select to authenticated using ((select public.can_view_rates()));

create policy rate_exemptions_write on public.rate_exemptions
  for all to authenticated
  using ((select public.can_edit_rates()))
  with check ((select public.can_edit_rates()));

-- -------------------------------------------------------------
-- 取引先ごとの最後の配置日（［単価なし］の絞り込み・2026-12-18）
--
-- 🔴 ［単価なし］は「配置が1件でもある取引先」を出す（期間で切らない・12/18 柴山 案A）。
--   アプリで枠を全件読むと、枠は月 1,600件ほど増えるので年々重くなる。DB で取引先ごとに1行へ畳む。
-- 🔴 security_invoker：読む人の権限（RLS）で shifts・sites を読む。ビュー経由で RLS を素通りさせない。
-- -------------------------------------------------------------
create view public.customer_last_work
with (security_invoker = true) as
select s.customer_id,
       max(sh.work_date) as last_work_date
  from public.shifts sh
  join public.sites s on s.id = sh.site_id
 where s.customer_id is not null
 group by s.customer_id;

comment on view public.customer_last_work is
  '取引先ごとの最後の配置日（枠 → 現場 → 取引先）。取引先単価の［単価なし］で使う（2026-12-18）';

-- -------------------------------------------------------------
-- 確認用（tables = 1・policies = 2・views = 1 なら入っている）
-- 🔴 このあと supabase/checks/rls-audit.sql も流す（✅ 1行）
-- -------------------------------------------------------------
select
  (select count(*) from information_schema.tables
    where table_schema = 'public' and table_name = 'rate_exemptions') as tables,
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'rate_exemptions')    as policies,
  (select count(*) from pg_class
    where relname = 'customer_last_work' and relkind = 'v'
      and 'security_invoker=true' = any (reloptions))                  as views;
