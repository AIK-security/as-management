-- =============================================================
-- 取引先単価（2026-12-10）
--   🟠 開発用で確かめてから本番へ。本番は単価の画面ができてから流す（使う画面が無いうちは流さない）
--   2026-12-10 柴山決定：書き込み＝事務・管理者／一覧の数字は中身から引く／請求情報は管制にも見えてよい／締日は数字（31＝末日）
--
-- 設計：docs/unit-price-design.md §2（西牧さんの回答 12/9）
--   単価表マスタ（rate_cards）＋中身は「条件→金額」の行（rate_card_items）
--   ＋割り当ての履歴（rate_assignments・取引先で持ち、現場で上書き・稼働日から）
--   ＋別途加算料金（extra_charges）＋担当者（customer_contacts）＋請求情報（customers の列）
--
-- 🔴 設計案から変えたこと（2026-12-10）
--   ① rate_cards.headline_amount（一覧で見せる数字）は持たない。
--      中身の行（日勤・平日・交通誘導・通常・人/日）と同じ事実の写しになる（s20 §6 原則1「1事実1か所」）。
--      一覧の数字は画面で中身の行から引く。その行が無い表（京急の誘導員A・B など）は空で見せる。
--   ② 書き込みは office・admin。既存の can_edit()（control・admin）は使わない。
--      単価を管理するのは事務（回答⑦）。
--   ③ 🔴 2026-12-11：見られる範囲に管制を足した（柴山）。管制は取引先と交渉し、配置も組むため。
--      書き込みは事務・管理者のまま。担当者（連絡先）も同じ範囲になる。
--
-- 🔴 見られる範囲は can_view_rates() の1か所で決める（unit-price-design.md §5 #1）。
--   社長・管制に広げるときは、この関数の中身を変えるだけでよい。
--
-- 🔴 取引先名・単価の値はこのファイルに書かない（受領資料と同じ扱い）。初期データは移し替えスクリプトで入れる。
-- =============================================================

-- -------------------------------------------------------------
-- 権限の関数（auth_roles.sql の is_staff() と同じ形）
-- -------------------------------------------------------------
create or replace function public.can_view_rates()
  returns boolean
  language sql
  security definer
  stable
  set search_path = public
as $$
  select public.current_app_role() in ('office', 'admin', 'control');
$$;

create or replace function public.can_edit_rates()
  returns boolean
  language sql
  security definer
  stable
  set search_path = public
as $$
  select public.current_app_role() in ('office', 'admin');
$$;

-- -------------------------------------------------------------
-- 現場が「その取引先の現場」であることを DB で保つための受け口
--   rate_assignments などの (site_id, customer_id) から sites (id, customer_id) を指す。
--   現場の得意先を付け替えたら、割り当て側の customer_id も追随する（on update cascade）。
--   ＝ consistency_guards.sql の departments (id, jurisdiction_id) と同じ形
-- -------------------------------------------------------------
alter table public.sites
  add constraint sites_id_customer_key unique (id, customer_id);

-- -------------------------------------------------------------
-- 1. rate_cards（単価表）
-- -------------------------------------------------------------
create table public.rate_cards (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,          -- 例：「標準 19」「中央建築設備 特別」
  terms       text,                          -- 注記（確認事項の文章）
  status      text not null default 'active' check (status in ('active', 'inactive')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.rate_cards is
  '単価表（2026-12-10）。数字が同じならどの取引先でも同じ表（西牧さん回答①）。廃止しても過去の割り当ては残す';

-- -------------------------------------------------------------
-- 2. rate_card_items（単価表の中身 ＝ 1行1マス）
--   表の形が1つではない（16マス／24マス／残業が「平日・土曜」「休日」の2つ／平日・休日のみ／誘導員A・B）
--   → 格子の列を固定せず、条件の組み合わせ1つにつき1行で持つ
-- -------------------------------------------------------------
create table public.rate_card_items (
  id            uuid primary key default gen_random_uuid(),
  rate_card_id  uuid not null references public.rate_cards (id) on delete cascade,
  job           text not null check (job in ('traffic', 'train', 'other')),  -- 交通誘導員／列車見張員／その他
  label         text,                       -- job = 'other' のときの名前（京急の「誘導員A」など）
  shift         text not null check (shift in ('day', 'night')),
  day_kind      text not null check (day_kind in ('weekday', 'saturday', 'holiday', 'weekday_saturday', 'all')),
  is_overtime   boolean not null default false,
  unit          text not null default 'person_day' check (unit in ('person_day', 'hour')),
  amount        integer not null check (amount >= 0),   -- 円
  sort          smallint not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint rate_card_items_label_check
    check ((job = 'other') = (label is not null and btrim(label) <> ''))
);

-- 同じ表の同じマスに2つの金額を入れさせない
--   label は空がありうる。unique は空どうしを別物とみなすため、空を '' に置き換えた索引で一意にする
--   （unique nulls not distinct は PostgreSQL 15 以上でしか書けない。版に依らない形にした）
create unique index rate_card_items_cell_key
  on public.rate_card_items (rate_card_id, job, coalesce(label, ''), shift, day_kind, is_overtime, unit);

comment on table public.rate_card_items is
  '単価表の中身。条件（職種×勤務帯×曜日区分×通常/残業×単位）→ 金額 を1行で持つ（2026-12-10）';

-- -------------------------------------------------------------
-- 3. rate_assignments（割り当て ＝ 単価の推移）
--   ある日・ある現場の単価 ＝ 〈取引先×その現場〉で effective_from ≤ その日 の最新
--                           → 無ければ〈取引先全体（site_id が空）〉で同じ引き方
--   改定は行を足すだけ。消さない＝そのまま推移になる（回答③）
-- -------------------------------------------------------------
create table public.rate_assignments (
  id              uuid primary key default gen_random_uuid(),
  customer_id     uuid not null references public.customers (id),
  site_id         uuid,                          -- 空＝取引先全体。入っていればその現場だけ上書き
  rate_card_id    uuid not null references public.rate_cards (id),
  effective_from  date not null,                 -- この稼働日の分から（回答②）
  note            text,                          -- 「○月請求書に同封」など
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint rate_assignments_site_customer_fkey
    foreign key (site_id, customer_id) references public.sites (id, customer_id) on update cascade
);

-- 同じ日から2つの表が効く状態を作らせない（site_id が空＝取引先全体どうしも重ねさせない）
--   空の site_id を決まった値に置き換えて一意にする（版に依らない形 ─ rate_card_items と同じ）
create unique index rate_assignments_effective_key
  on public.rate_assignments
     (customer_id, coalesce(site_id, '00000000-0000-0000-0000-000000000000'::uuid), effective_from);

create index rate_assignments_lookup_idx
  on public.rate_assignments (customer_id, site_id, effective_from desc);

comment on table public.rate_assignments is
  '単価表の割り当て。取引先全体（site_id 空）か現場ごと。effective_from の稼働日から有効。改定は行を足す（2026-12-10）';

-- -------------------------------------------------------------
-- 4. extra_charges（別途加算料金）
--   推移は持たない（回答③が求めたのは単価の推移だけ）。要るなら effective_from を足す
-- -------------------------------------------------------------
create table public.extra_charges (
  id           uuid primary key default gen_random_uuid(),
  customer_id  uuid not null references public.customers (id),
  site_id      uuid,
  name         text not null,                  -- 例：緊急対応／トランシーバー
  unit         text,                           -- 例：人/日・台/日・式
  amount       integer check (amount >= 0),    -- 円。金額で書けないもの（実費など）は空にして note へ
  note         text,
  sort         smallint not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint extra_charges_site_customer_fkey
    foreign key (site_id, customer_id) references public.sites (id, customer_id) on update cascade,
  constraint extra_charges_amount_or_note_check
    check (amount is not null or (note is not null and btrim(note) <> ''))
);

comment on table public.extra_charges is
  '別途加算料金。取引先全体か現場ごと。金額が無いもの（実費請求など）は note に書く（2026-12-10）';

-- -------------------------------------------------------------
-- 5. customer_contacts（担当者）
--   🔴 個人情報（氏名・携帯・メール）。見られる範囲は単価と同じ（12/9 決定2）
--   site_id が入っていればその現場の担当者（東急建設・フジタのように現場で変わる取引先 ─ 回答⑤）
-- -------------------------------------------------------------
create table public.customer_contacts (
  id           uuid primary key default gen_random_uuid(),
  customer_id  uuid not null references public.customers (id),
  site_id      uuid,
  name         text not null,
  department   text,
  tel          text,
  fax          text,
  mobile       text,
  email        text,
  note         text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint customer_contacts_site_customer_fkey
    foreign key (site_id, customer_id) references public.sites (id, customer_id) on update cascade
);

comment on table public.customer_contacts is
  '取引先の担当者（発注確認書の欄）。site_id があればその現場の担当。個人情報のため閲覧は can_view_rates()（2026-12-10）';

-- -------------------------------------------------------------
-- 6. customers に請求情報の列を足す
--   🔴 customers は職員全員（管制を含む）が読める。ここに置くのは個人情報でも単価でもないものだけ
--   🟠 請求先の名前は既存の billing_name（ShiftMax 由来の「請求名」）を使う想定。中身が同じか、取り込みで確かめる
-- -------------------------------------------------------------
alter table public.customers
  add column if not exists invoice_registration_no text,   -- 登録番号（インボイス）
  add column if not exists bill_to_address         text,   -- 請求先の住所（発注者と違うとき）
  add column if not exists closing_day             smallint check (closing_day between 1 and 31),  -- 締日。31＝末日
  add column if not exists invoice_due_note        text,   -- 必着日（「翌月5日必着」など。形を見てから締める）
  add column if not exists payment_note            text,   -- 支払日（「翌月末払い」など。同上）
  add column if not exists uses_designated_invoice boolean not null default false,  -- 指定請求書の有無
  add column if not exists billing_note            text;   -- 請求の備考

-- -------------------------------------------------------------
-- updated_at の自動更新
-- -------------------------------------------------------------
create trigger rate_cards_touch        before update on public.rate_cards        for each row execute function public.touch_updated_at();
create trigger rate_card_items_touch   before update on public.rate_card_items   for each row execute function public.touch_updated_at();
create trigger rate_assignments_touch  before update on public.rate_assignments  for each row execute function public.touch_updated_at();
create trigger extra_charges_touch     before update on public.extra_charges     for each row execute function public.touch_updated_at();
create trigger customer_contacts_touch before update on public.customer_contacts for each row execute function public.touch_updated_at();

-- -------------------------------------------------------------
-- RLS（各表 _select と _write の2本）
--   🔴 関数は (select …) で包む（20261005000000_rls_initplan.sql）
-- -------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['rate_cards', 'rate_card_items', 'rate_assignments', 'extra_charges', 'customer_contacts']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using ((select public.can_view_rates()))',
      t || '_select', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.can_edit_rates())) with check ((select public.can_edit_rates()))',
      t || '_write', t);
  end loop;
end;
$$;

-- -------------------------------------------------------------
-- 確認用（tables = 5・policies = 10・columns = 7・functions = 2 なら入っている）
-- 🔴 このあと supabase/checks/rls-audit.sql も流す（✅ 1行）
-- -------------------------------------------------------------
select
  (select count(*) from information_schema.tables
    where table_schema = 'public'
      and table_name in ('rate_cards', 'rate_card_items', 'rate_assignments', 'extra_charges', 'customer_contacts')) as tables,
  (select count(*) from pg_policies
    where schemaname = 'public'
      and tablename in ('rate_cards', 'rate_card_items', 'rate_assignments', 'extra_charges', 'customer_contacts'))  as policies,
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'customers'
      and column_name in ('invoice_registration_no', 'bill_to_address', 'closing_day', 'invoice_due_note',
                          'payment_note', 'uses_designated_invoice', 'billing_note'))                         as columns,
  (select count(*) from pg_proc
    where proname in ('can_view_rates', 'can_edit_rates'))                                                    as functions;
