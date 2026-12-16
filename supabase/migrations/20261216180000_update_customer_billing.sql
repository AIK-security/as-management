-- =============================================================
-- 請求情報を事務が直せるようにする（2026-12-16）
--
-- 🔴 なぜ関数にするのか（RLS を広げない理由）
--   請求情報の列は customers（得意先）にある（20261210000000_unit_prices.sql の 6）。
--   customers の書き込みは管制・管理者（can_edit）で、事務は書けない。
--   ここで customers の update を事務に開くと、名前・コード・管轄など**管制のマスタの列まで**事務が書ける。
--   → 請求情報の7列だけを書く関数を用意し、関数の中で can_edit_rates()（事務・管理者）を確かめる。
--   列を足すときは、この関数の引数と update の両方に足す。
--
-- 🔴 SECURITY DEFINER（RLS を越えて customers を書く）なので、
--   ① 権限は関数の先頭で必ず確かめる ② search_path を固定する ③ anon からは呼べなくする。
--
-- 請求名（billing_name）は入れない：管制の得意先マスタと取り込み（ShiftMax 由来）で扱っている列のため。
-- =============================================================

create or replace function public.update_customer_billing(
  p_customer_id             uuid,
  p_invoice_registration_no text,
  p_bill_to_address         text,
  p_closing_day             smallint,
  p_invoice_due_note        text,
  p_payment_note            text,
  p_uses_designated_invoice boolean,
  p_billing_note            text
)
  returns void
  language plpgsql
  security definer
  set search_path = public
as $$
begin
  if not public.can_edit_rates() then
    raise exception '請求情報を書き換える権限がありません' using errcode = '42501';
  end if;

  update public.customers
     set invoice_registration_no = nullif(btrim(p_invoice_registration_no), ''),
         bill_to_address         = nullif(btrim(p_bill_to_address), ''),
         closing_day             = p_closing_day,
         invoice_due_note        = nullif(btrim(p_invoice_due_note), ''),
         payment_note            = nullif(btrim(p_payment_note), ''),
         uses_designated_invoice = coalesce(p_uses_designated_invoice, false),
         billing_note            = nullif(btrim(p_billing_note), '')
   where id = p_customer_id;

  if not found then
    raise exception '得意先が見つかりません' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.update_customer_billing(uuid, text, text, smallint, text, text, boolean, text) from public, anon;
grant execute on function public.update_customer_billing(uuid, text, text, smallint, text, text, boolean, text) to authenticated;

comment on function public.update_customer_billing(uuid, text, text, smallint, text, text, boolean, text) is
  '得意先の請求情報7列だけを書く。事務・管理者（can_edit_rates）に限る。customers の RLS は広げない（2026-12-16）';

-- 確認（流したあと）：1 が出れば入っている
-- select count(*) from pg_proc where proname = 'update_customer_billing';
