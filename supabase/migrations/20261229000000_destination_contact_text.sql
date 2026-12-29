-- =============================================================
-- 請求先の担当者を、請求先に直接書く形に変える（2026-12-29・西牧さんの要望／柴山決定）
--   🔴 列を消すので、出し方は2段：開発用で確かめる →
--      vercel deploy --prod --skip-domain → 本番に流す（✅ を確かめる）→ vercel promote
--
-- 変えること
--   ① billing_destinations.contact_id（単価画面の担当者を指す）→ contact_name（名前を直接書く）
--      ・いま付いている担当者の名前を移す
--      ・作業所名が空で担当者だけの請求先は、担当者の名前を作業所名に移す
--   ② 作業所名（office_name）を必須にする
--   ③ 請求先・工事件名・現場の紐づけを1回で登録する関数を足す（途中で失敗したら全部戻る）
--   ④ 請求先の画面から単価画面の担当者を足すことは無くなるので、その許可を外す
--
-- 単価画面の担当者（customer_contacts）は1件も変えない。
-- =============================================================

begin;

-- ① ②
alter table public.billing_destinations
  add column contact_name text check (btrim(contact_name) <> '');

update public.billing_destinations d
   set contact_name = case when d.office_name is null then null else btrim(c.name) end,
       office_name  = coalesce(d.office_name, btrim(c.name))
  from public.customer_contacts c
 where c.id = d.contact_id;

-- contact_id に付いていた外部キーと「作業所名か担当者のどちらか」の検査も一緒に消える
alter table public.billing_destinations
  drop column contact_id,
  alter column office_name set not null;

comment on column public.billing_destinations.contact_name is
  '担当者の名前。請求先に直接書く（2026-12-29）。単価画面の担当者（customer_contacts）とはつながない';

-- ③ security invoker ＝ 呼んだ人の RLS が効く
create function public.add_billing_destination(
  p_customer_id uuid,
  p_destination jsonb,
  p_title       text,     -- 空なら請求先だけ
  p_site_ids    uuid[]    -- 工事件名に紐づける現場。空でもよい
)
  returns uuid
  language plpgsql
  set search_path = public
as $$
declare
  v_destination uuid;
  v_title       uuid;
begin
  if not public.has_permission('billing_edit') then
    raise exception '権限がありません' using errcode = '42501';
  end if;

  insert into public.billing_destinations
    (customer_id, office_name, contact_name, address, closing_day, invoice_due_note, payment_note,
     uses_designated_invoice, delivery_note, note, status)
  select p_customer_id, x.office_name, x.contact_name, x.address, x.closing_day, x.invoice_due_note, x.payment_note,
         x.uses_designated_invoice, x.delivery_note, x.note, x.status
    from jsonb_to_record(p_destination)
      as x(office_name text, contact_name text, address text, closing_day smallint, invoice_due_note text,
           payment_note text, uses_designated_invoice boolean, delivery_note text, note text, status text)
  returning id into v_destination;

  if nullif(btrim(p_title), '') is not null then
    insert into public.work_titles (customer_id, destination_id, name)
    values (p_customer_id, v_destination, btrim(p_title))
    returning id into v_title;

    if coalesce(cardinality(p_site_ids), 0) > 0 then
      perform public.link_sites_to_title(p_customer_id, p_site_ids, v_title);
    end if;
  end if;

  return v_destination;
end;
$$;

revoke execute on function public.add_billing_destination(uuid, jsonb, text, uuid[]) from public, anon;
grant execute on function public.add_billing_destination(uuid, jsonb, text, uuid[]) to authenticated;

comment on function public.add_billing_destination(uuid, jsonb, text, uuid[]) is
  '請求先を足す。工事件名と現場の紐づけも一緒に登録できる（途中で失敗したら全部戻る・2026-12-29）';

-- ④
drop policy customer_contacts_insert_billing on public.customer_contacts;

commit;

-- -------------------------------------------------------------
-- 確認（最後の1行だけが表示される。判定が ✅ ならよい）
-- 🔴 このあと supabase/checks/rls-audit.sql も流す（✅ 1行）
-- -------------------------------------------------------------
with c as (
  select
    (select count(*) from information_schema.columns
      where table_schema = 'public' and table_name = 'billing_destinations' and column_name = 'contact_id')   as old_column,
    (select count(*) from information_schema.columns
      where table_schema = 'public' and table_name = 'billing_destinations' and column_name = 'contact_name') as new_column,
    (select count(*) from pg_proc where proname = 'add_billing_destination')                                  as fn,
    (select count(*) from pg_policies
      where schemaname = 'public' and tablename = 'customer_contacts')                                        as policies,
    (select count(*) from public.billing_destinations)                                                        as destinations,
    (select count(*) from public.billing_destinations where contact_name is not null)                         as with_contact
)
select case when old_column = 0 and new_column = 1 and fn = 1 and policies = 2
            then '✅ 適用できました'
            else '🔴 そろっていません。デプロイしないでください' end as 判定,
       old_column as 古い列, new_column as 新しい列, fn as 関数, policies as 担当者のポリシー,
       destinations as 請求先, with_contact as 担当者あり
  from c;
