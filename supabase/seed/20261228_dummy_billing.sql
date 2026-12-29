-- =============================================================
-- 請求先・工事件名と、単価の一覧の見本データ（2026-12-28）── 🔴 開発用だけ。本番に流さない
--
-- 西牧さんに見せるための架空の値。何度流しても同じ結果になる（見本の行だけを消してから入れる）。
-- 前提：20260902_dummy_board.sql と 20261211_dummy_rates.sql を流してある。
--   画面で足した請求先・工事件名には触らない（見本の行は note = '見本' で見分ける）。
-- =============================================================

begin;

-- 🔴 本番で流してしまったときの止め。ダミーの取引先（固定の id）が無ければ何もせず終わる
do $$
begin
  if not exists (select 1 from public.customers
                  where id = '40000000-0000-4000-8000-000000000001' and name = 'アルファ建設') then
    raise exception 'ダミーの取引先がありません。開発用の DB ではないようです（何も変えていません）';
  end if;
end;
$$;

delete from public.site_billing_links
 where work_title_id in (select id from public.work_titles where note = '見本');
delete from public.work_titles          where note = '見本';
delete from public.billing_destinations where note = '見本';
delete from public.customer_contacts    where note = '見本';
delete from public.rate_assignments     where note = '見本';

-- ダミーの取引先10社それぞれに、担当者2人・請求先2つ・工事件名2つ
with c as (
  select id, row_number() over (order by id) as n
    from public.customers
   where id::text like '40000000-0000-4000-8000-%'
), p as (
  insert into public.customer_contacts (customer_id, name, department, note)
  select c.id, v.name, v.dept, '見本'
    from c cross join (values ('見本 一郎', '北工事部'), ('見本 花子', '南工事部')) v(name, dept)
  returning id, customer_id, name
), d as (
  insert into public.billing_destinations (customer_id, office_name, contact_id, note)
  select p.customer_id, case p.name when '見本 一郎' then '北作業所' else '南作業所' end, p.id, '見本'
    from p
  returning id, customer_id, office_name
)
insert into public.work_titles (customer_id, destination_id, name, note)
select d.customer_id, d.id, case d.office_name when '北作業所' then '北地区 改良工事' else '南地区 補修工事' end, '見本'
  from d;

-- 現場の紐づけ。取引先ごとに現場を順番に：北だけ → 南だけ → 両方（ほか1件）→ 紐づけなし
with s as (
  select id, customer_id, (row_number() over (partition by customer_id order by id) - 1) % 4 as k
    from public.sites
   where customer_id::text like '40000000-0000-4000-8000-%'
)
insert into public.site_billing_links (site_id, customer_id, work_title_id)
select s.id, s.customer_id, t.id
  from s
  join public.work_titles t on t.customer_id = s.customer_id and t.note = '見本'
 where (t.name like '北地区%' and s.k in (0, 2))
    or (t.name like '南地区%' and s.k in (1, 2))
on conflict (site_id, work_title_id) do nothing;

-- 単価の一覧に並ぶように、まだ単価の無い取引先へダミーの単価表を割り当てる
insert into public.rate_assignments (customer_id, rate_card_id, effective_from, note)
select c.id, r.id, date '2026-04-01', '見本'
  from (select id, row_number() over (order by id) as n
          from public.customers
         where id::text like '40000000-0000-4000-8000-%') c
  join (select id, row_number() over (order by name) as n
          from public.rate_cards where name like 'ダミー%') r
    on r.n = (c.n - 1) % (select count(*) from public.rate_cards where name like 'ダミー%') + 1
 where not exists (select 1 from public.rate_assignments a where a.customer_id = c.id);

commit;

-- 確認：請求先 20・工事件名 20・紐づけは 1 以上
select (select count(*) from public.billing_destinations where note = '見本') as 請求先,
       (select count(*) from public.work_titles where note = '見本')          as 工事件名,
       (select count(*) from public.site_billing_links
         where work_title_id in (select id from public.work_titles where note = '見本')) as 紐づけ,
       (select count(*) from public.rate_assignments where note = '見本')     as 単価の割り当て;
