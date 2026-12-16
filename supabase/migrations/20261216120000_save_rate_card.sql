-- =============================================================
-- 単価表を1回で保存する関数（2026-12-16）
--
-- 🔴 なぜ関数にするのか
--   単価表の保存は「表の名前・注記を書く」＋「中身の行を入れ替える（消して入れ直す）」の2段になる。
--   アプリから別々に送ると、2段目で失敗したときに**中身が空の表**が残る（その表を使う取引先すべての単価が消えて見える）。
--   関数の中は1つのトランザクションなので、途中で失敗すれば全部が元に戻る。
--
-- 🔴 security invoker（既定）。呼んだ人の権限で動くので、RLS（can_edit_rates＝事務・管理者）がそのまま効く。
--   SECURITY DEFINER にしない ─ 権限の判断を RLS の1か所に残すため。
--
-- 中身の行の id は保存のたびに変わる（行を指している表は無い）。
-- =============================================================

create or replace function public.save_rate_card(
  p_id     uuid,     -- null なら新しい表を作る
  p_name   text,
  p_terms  text,
  p_status text,
  p_items  jsonb     -- [{job, label, shift, day_kind, is_overtime, unit, amount, sort}, ...]
)
  returns uuid
  language plpgsql
  set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_id is null then
    insert into public.rate_cards (name, terms, status)
    values (p_name, p_terms, p_status)
    returning id into v_id;
  else
    update public.rate_cards
       set name = p_name, terms = p_terms, status = p_status
     where id = p_id
    returning id into v_id;
    -- RLS で見えない・書けない場合も 0 行になる。黙って成功にしない
    if v_id is null then
      raise exception '単価表が見つからないか、書き換える権限がありません' using errcode = '42501';
    end if;
  end if;

  delete from public.rate_card_items where rate_card_id = v_id;

  insert into public.rate_card_items (rate_card_id, job, label, shift, day_kind, is_overtime, unit, amount, sort)
  select v_id, x.job, nullif(btrim(x.label), ''), x.shift, x.day_kind, x.is_overtime, x.unit, x.amount, x.sort
    from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb))
      as x(job text, label text, shift text, day_kind text, is_overtime boolean, unit text, amount integer, sort smallint);

  return v_id;
end;
$$;

revoke execute on function public.save_rate_card(uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.save_rate_card(uuid, text, text, text, jsonb) to authenticated;

comment on function public.save_rate_card(uuid, text, text, text, jsonb) is
  '単価表の名前・注記・状態と中身の行を1回で保存する（中身は入れ替え）。RLS は呼んだ人の権限で効く（2026-12-16）';

-- 確認（流したあと）：1 が出れば入っている
-- select count(*) from pg_proc where proname = 'save_rate_card';
