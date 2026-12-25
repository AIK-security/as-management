-- =============================================================
-- 現場を複数の工事件名に紐づけられるようにする＋請求先の画面から担当者を足せるようにする（2026-12-25）
--   🔴 開発用で確かめる → 本番に流す → 最後の確認が ✅ になってからデプロイ。
--
-- 設計：docs/billing-hierarchy-design.md §7
--   やめたこと：「いつから」（effective_from）／請求先だけに付ける／「工事件名は不要」の印。
--   理由：件名が月で行き来する現場では、日付の変え忘れが「黙って前の件名で請求」になる。
--         どの件名で請求したかは、請求画面で選んで実績1件ごとに記録する（第2弾で作る）。
--
-- 🔴 「請求先だけ」「不要の印」の行があれば、引き継ぎ先が無いので止まる（何も変わらない）。
-- =============================================================

begin;

do $$
declare
  n integer;
begin
  select count(*) into n from public.site_billing_links where work_title_id is null;
  if n > 0 then
    raise exception '工事件名の無い紐づけが % 件あります。扱いを決めてから流してください（何も変えていません）', n;
  end if;
end;
$$;

-- -------------------------------------------------------------
-- 1. 紐づけの表：現場 × 工事件名（1現場に複数）
--   同じ現場・同じ件名の行が日付違いで2つあれば、1つにまとめる
-- -------------------------------------------------------------
drop function public.link_sites_to_billing(uuid, uuid[], uuid, uuid, date);

delete from public.site_billing_links a
 using public.site_billing_links b
 where a.site_id = b.site_id
   and a.work_title_id = b.work_title_id
   and (a.effective_from, a.id) > (b.effective_from, b.id);

-- 列に付いていた制約（1つだけ指す・同じ日は1つ・請求先の外部キー）も一緒に消える
alter table public.site_billing_links
  drop column destination_id,
  drop column effective_from,
  alter column work_title_id set not null,
  add constraint site_billing_links_site_title_key unique (site_id, work_title_id);

comment on table public.site_billing_links is
  '現場 × 工事件名（1現場に複数）。どの件名で請求したかは持たない＝請求のときに実績ごとに記録する（2026-12-25）';

-- -------------------------------------------------------------
-- 2. 現場をまとめて紐づける（security invoker ＝ RLS が効く）
--   別の取引先の現場が混ざっていれば全部戻る。もう紐づいているものはそのまま
-- -------------------------------------------------------------
create function public.link_sites_to_title(
  p_customer_id   uuid,
  p_site_ids      uuid[],
  p_work_title_id uuid
)
  returns void
  language plpgsql
  set search_path = public
as $$
begin
  if not public.has_permission('billing_edit') then
    raise exception '権限がありません' using errcode = '42501';
  end if;

  if coalesce(cardinality(p_site_ids), 0) = 0
     or (select count(*) from public.sites where id = any (p_site_ids) and customer_id = p_customer_id)
        <> (select count(distinct x) from unnest(p_site_ids) as x) then
    raise exception 'この取引先の現場ではないものが混ざっています' using errcode = 'P0002';
  end if;

  insert into public.site_billing_links (site_id, customer_id, work_title_id)
  select distinct x, p_customer_id, p_work_title_id
    from unnest(p_site_ids) as x
  on conflict (site_id, work_title_id) do nothing;
end;
$$;

-- -------------------------------------------------------------
-- 3. 担当者の「追加だけ」を billing_edit にも開く
--   直す・消すは今までどおり［単価・請求情報を編集］（customer_contacts_write）
-- -------------------------------------------------------------
create policy customer_contacts_insert_billing on public.customer_contacts
  for insert to authenticated
  with check ((select public.has_permission('billing_edit')));

commit;

-- -------------------------------------------------------------
-- 確認（最後の1行だけが表示される。判定が ✅ ならよい）
-- 🔴 このあと supabase/checks/rls-audit.sql も流す（✅ 1行）
-- -------------------------------------------------------------
with c as (
  select
    (select count(*) from information_schema.columns
      where table_schema = 'public' and table_name = 'site_billing_links'
        and column_name in ('destination_id', 'effective_from'))                          as old_columns,
    (select count(*) from pg_constraint where conname = 'site_billing_links_site_title_key') as uniq,
    (select count(*) from pg_proc where proname = 'link_sites_to_title')                  as fn,
    (select count(*) from pg_proc where proname = 'link_sites_to_billing')                as old_fn,
    (select count(*) from pg_policies
      where schemaname = 'public' and tablename = 'customer_contacts')                    as policies,
    (select count(*) from public.site_billing_links)                                      as links
)
select case when old_columns = 0 and uniq = 1 and fn = 1 and old_fn = 0 and policies = 3
            then '✅ 適用できました'
            else '🔴 そろっていません。デプロイしないでください' end as 判定,
       old_columns as 古い列, uniq as 重複止め, fn as 新しい関数, old_fn as 古い関数,
       policies as 担当者のポリシー, links as 紐づけの件数
  from c;
