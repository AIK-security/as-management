-- =============================================================
-- 取引先単価のダミー（2026-12-11）── 🔴 開発用だけ。本番に流さない
--
-- 単価の閲覧画面（/masters/rates）を確かめるための架空の値。
-- 取引先は開発用 DB にある得意先（ダミー）から、名前順に3社を使う。
--   1社目：標準 19（24マス）→ 来月から標準 24 に変わる予定・現場1件だけ例外（特別）・別途加算・担当者
--   2社目：標準 24（残業の無い16マスの形）
--   3社目：形の違う表（誘導員A・B・時間単価）
-- 何度流しても同じ結果になるよう、先にダミーの表を消してから入れる。
-- =============================================================

-- 付けた単価はテンプレートの写しなので、写しの元（template_id）で探す（2026-12-31）
delete from public.rate_assignments where rate_card_id in (select c.id from public.rate_cards c join public.rate_cards t on t.id = c.template_id where t.name like 'ダミー%');
delete from public.extra_charges     where name like 'ダミー%';
delete from public.customer_contacts where name like 'ダミー%';
delete from public.rate_cards        where name like 'ダミー%';

insert into public.rate_cards (name, terms) values
  ('ダミー 標準 19', '休日は日曜・祝日。中番は夜勤扱い。前日17時以降の中止は100%請求。'),
  ('ダミー 標準 24', null),
  ('ダミー 特別', '列車見張の昼・夜だけを決めた特別単価'),
  ('ダミー 誘導員A・B', '先方の表。中止は前日50%・当日100%');

-- 標準 19：2職種 × 日勤・夜勤 × 平日・土曜・休日 × 通常／残業（24マス）
insert into public.rate_card_items (rate_card_id, job, shift, day_kind, is_overtime, amount, sort)
select c.id, j.job, s.shift, d.day_kind, o.ot,
       (case j.job when 'traffic' then 19000 else 22000 end)
       + (case s.shift when 'night' then 3000 else 0 end)
       + (case d.day_kind when 'saturday' then 1000 when 'holiday' then 2000 else 0 end)
       - (case when o.ot then 16000 else 0 end),
       row_number() over ()
  from public.rate_cards c
 cross join (values ('traffic'), ('train')) j(job)
 cross join (values ('day'), ('night')) s(shift)
 cross join (values ('weekday'), ('saturday'), ('holiday')) d(day_kind)
 cross join (values (false), (true)) o(ot)
 where c.name = 'ダミー 標準 19';

-- 標準 24：残業の無い形（16マスの通常だけ）
insert into public.rate_card_items (rate_card_id, job, shift, day_kind, is_overtime, amount, sort)
select c.id, j.job, s.shift, d.day_kind, false,
       (case j.job when 'traffic' then 24000 else 27000 end)
       + (case s.shift when 'night' then 3000 else 0 end)
       + (case d.day_kind when 'saturday' then 1000 when 'holiday' then 2000 else 0 end),
       row_number() over ()
  from public.rate_cards c
 cross join (values ('traffic'), ('train')) j(job)
 cross join (values ('day'), ('night')) s(shift)
 cross join (values ('weekday'), ('saturday'), ('holiday')) d(day_kind)
 where c.name = 'ダミー 標準 24';

-- 標準 24 の残業は見積書の形（時間単価・曜日を分けない）
insert into public.rate_card_items (rate_card_id, job, shift, day_kind, is_overtime, unit, amount, sort)
select c.id, j.job, s.shift, 'all', true, 'hour',
       (case j.job when 'traffic' then 3800 else 4200 end) + (case s.shift when 'night' then 600 else 0 end),
       100 + row_number() over ()
  from public.rate_cards c
 cross join (values ('traffic'), ('train')) j(job)
 cross join (values ('day'), ('night')) s(shift)
 where c.name = 'ダミー 標準 24';

-- 特別：列車見張の昼・夜だけ
insert into public.rate_card_items (rate_card_id, job, shift, day_kind, amount, sort)
select c.id, 'train', v.shift, 'all', v.amount, v.sort
  from public.rate_cards c
 cross join (values ('day', 30000, 1), ('night', 34000, 2)) v(shift, amount, sort)
 where c.name = 'ダミー 特別';

-- 誘導員A・B：平日／休日のみ＋時間単価
insert into public.rate_card_items (rate_card_id, job, label, shift, day_kind, unit, amount, sort)
select c.id, 'other', v.label, v.shift, v.day_kind, v.unit, v.amount, v.sort
  from public.rate_cards c
 cross join (values
   ('誘導員A', 'day', 'weekday', 'person_day', 20300, 1),
   ('誘導員A', 'day', 'holiday', 'person_day', 22300, 2),
   ('誘導員B', 'day', 'weekday', 'person_day', 21800, 3),
   ('誘導員B', 'day', 'holiday', 'person_day', 23800, 4),
   ('誘導員A', 'day', 'all',     'hour',        2500, 5)
 ) v(label, shift, day_kind, unit, amount, sort)
 where c.name = 'ダミー 誘導員A・B';

-- 割り当て
with cust as (
  select id, row_number() over (order by name) as n from public.customers order by name limit 3
), card as (
  select id, name from public.rate_cards where name like 'ダミー%'
)
insert into public.rate_assignments (customer_id, rate_card_id, effective_from, note)
select cust.id, card.id, v.from_date::date, v.note
  from (values
    (1, 'ダミー 標準 19', '2025-04-01', null),
    (1, 'ダミー 標準 24', to_char(date_trunc('month', now()) + interval '1 month', 'YYYY-MM-DD'), '値上げの案内を同封済み'),
    (1, 'ダミー 標準 19', '2024-04-01', null),
    (2, 'ダミー 標準 24', '2025-10-01', null),
    (3, 'ダミー 誘導員A・B', '2026-04-01', '2026年度の表')
  ) v(n, card_name, from_date, note)
  join cust on cust.n = v.n
  join card on card.name = v.card_name;

-- 1社目は 2024-04-01 を「標準 19 の前の表」に見せたいので、古い方は特別にしておく
update public.rate_assignments
   set rate_card_id = (select id from public.rate_cards where name = 'ダミー 特別')
 where effective_from = '2024-04-01'
   and rate_card_id in (select c.id from public.rate_cards c join public.rate_cards t on t.id = c.template_id where t.name = 'ダミー 標準 19');

-- 1社目の現場を1件だけ例外にする（その取引先の現場があれば）
insert into public.rate_assignments (customer_id, site_id, rate_card_id, effective_from, note)
select s.customer_id, s.id, (select id from public.rate_cards where name = 'ダミー 特別'), '2025-06-01', '列車見張のみ'
  from public.sites s
 where s.customer_id = (select id from public.customers order by name limit 1)
 order by s.name
 limit 1;

-- 別途加算・担当者（1社目）
insert into public.extra_charges (customer_id, name, unit, amount, note, sort)
select (select id from public.customers order by name limit 1), v.name, v.unit, v.amount, v.note, v.sort
  from (values
    ('ダミー 緊急対応', '人/日', 5000, null, 1),
    ('ダミー トランシーバー', '台/日', 500, null, 2),
    ('ダミー 交通費', null, null, '実費請求', 3)
  ) v(name, unit, amount, note, sort);

insert into public.customer_contacts (customer_id, name, department, tel, mobile, email)
values ((select id from public.customers order by name limit 1),
        'ダミー 担当 太郎', '工事部', '03-0000-0000', '090-0000-0000', 'dummy@example.com');

-- 確認：4 表・割り当て 5 以上
select (select count(*) from public.rate_cards where name like 'ダミー%') as cards,
       (select count(*) from public.rate_assignments
         where rate_card_id in (select c.id from public.rate_cards c join public.rate_cards t on t.id = c.template_id where t.name like 'ダミー%')) as assignments;
