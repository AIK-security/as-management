-- =============================================================
-- 単価表を「テンプレート」にし、付けた先で直接直せるようにする（2026-12-31・柴山決定）
--   🔴 前の版の画面は、名前の無い表があると単価の画面が落ちる。出し方は2段：
--      開発用で確かめる → vercel deploy --prod --skip-domain → 本番に流す（✅ を確かめる）→ vercel promote
--
-- 設計：docs/unit-price-design.md §7
--
-- 変えること
--   ① rate_cards を2種類に分ける
--        テンプレート（template_id が空）… 名前があり、「単価表の一覧」に出る
--        専用の表　（template_id がある）… 取引先・現場に付けたときに写したもの。名前は持たず、一覧に出さない
--   ② 割り当て1行に専用の表が1枚（使い回さない）。テンプレートを付けると DB が自動で写す
--   ③ いま付いている単価も、全部を専用の写しに切り替える（金額・日付・メモは変えない）
--   ④ 変更した日時と人を割り当てに残す
--   ⑤ 取引先の画面から数字を直して保存する関数（同じ日付の行があれば上書き、無ければ1行増える）
--   ⑥ テンプレートを直すとき、「同じ数字のままの写し」も一緒に直せるようにする
-- =============================================================

begin;

-- 確認用：切り替える前の「割り当て → 中身」を取っておく
create temporary table _before on commit drop as
select a.id, i.job, i.label, i.shift, i.day_kind, i.is_overtime, i.unit, i.amount
  from public.rate_assignments a
  join public.rate_card_items i on i.rate_card_id = a.rate_card_id;

-- -------------------------------------------------------------
-- ① テンプレートと専用の表
-- -------------------------------------------------------------
alter table public.rate_cards
  alter column name drop not null,
  add column template_id uuid references public.rate_cards (id),
  add column customized  boolean not null default false,
  add constraint rate_cards_template_check check (
    (template_id is null and name is not null and not customized)
    or (template_id is not null and name is null)
  );

create index rate_cards_template_idx on public.rate_cards (template_id);

comment on column public.rate_cards.template_id is
  '空＝テンプレート。入っていれば、そのテンプレートを写した取引先・現場専用の表（2026-12-31）。名前はテンプレートから引く';
comment on column public.rate_cards.customized is
  '専用の表の数字を、取引先の画面で直接直したか（2026-12-31）';

-- -------------------------------------------------------------
-- ④ 変更した日時と人
--   profiles は本人と管理者しか読めないので、id ではなく名前を残す（記録なので後から変わらなくてよい）
-- -------------------------------------------------------------
alter table public.rate_assignments
  add column changed_at      timestamptz not null default now(),
  add column changed_by_name text;

update public.rate_assignments set changed_at = created_at;

create function public.my_display_name()
  returns text
  language sql
  security definer
  stable
  set search_path = public
as $$
  select display_name from public.profiles where id = (select auth.uid());
$$;
revoke execute on function public.my_display_name() from public, anon;
grant execute on function public.my_display_name() to authenticated;

-- -------------------------------------------------------------
-- ② テンプレートを付けたら、専用の表に写す
--   画面・SQL のどこから付けても同じになるよう、DB で行う
-- -------------------------------------------------------------
create function public.rate_assignment_own_card()
  returns trigger
  language plpgsql
  set search_path = public
as $$
declare
  v_card public.rate_cards;
  v_new  uuid;
begin
  if tg_op = 'INSERT' then
    new.changed_by_name := coalesce(new.changed_by_name, public.my_display_name());
  end if;

  select * into v_card from public.rate_cards where id = new.rate_card_id;
  -- 見つからない → 外部キーに任せる／専用の表 → そのまま（使い回しは一意の索引が止める）
  if v_card.id is null or v_card.template_id is not null then
    return new;
  end if;

  insert into public.rate_cards (template_id, terms) values (v_card.id, v_card.terms) returning id into v_new;
  insert into public.rate_card_items (rate_card_id, job, label, shift, day_kind, is_overtime, unit, amount, sort)
  select v_new, job, label, shift, day_kind, is_overtime, unit, amount, sort
    from public.rate_card_items where rate_card_id = v_card.id;

  new.rate_card_id := v_new;
  return new;
end;
$$;

create trigger rate_assignments_own_card
  before insert or update of rate_card_id on public.rate_assignments
  for each row execute function public.rate_assignment_own_card();

-- 推移の行を消したら（または別の表に替えたら）、使わなくなった専用の表も消す
create function public.rate_assignment_drop_card()
  returns trigger
  language plpgsql
  set search_path = public
as $$
begin
  if tg_op = 'DELETE' or old.rate_card_id is distinct from new.rate_card_id then
    delete from public.rate_cards where id = old.rate_card_id and template_id is not null;
  end if;
  return null;
end;
$$;

create trigger rate_assignments_drop_card
  after delete or update of rate_card_id on public.rate_assignments
  for each row execute function public.rate_assignment_drop_card();

-- ③ いま付いている単価を写しに切り替える（上のトリガーが写す）
update public.rate_assignments set rate_card_id = rate_card_id;

create unique index rate_assignments_card_key on public.rate_assignments (rate_card_id);

-- -------------------------------------------------------------
-- 中身が同じかを比べるための文字列（並び順と注記は見ない）
-- -------------------------------------------------------------
create function public.rate_card_fingerprint(p_id uuid)
  returns text
  language sql
  stable
  set search_path = public
as $$
  select coalesce(string_agg(line, E'\n' order by line collate "C"), '')
    from (select concat_ws('|', job, coalesce(label, ''), shift, day_kind, is_overtime, unit, amount) as line
            from public.rate_card_items where rate_card_id = p_id) x;
$$;
revoke execute on function public.rate_card_fingerprint(uuid) from public, anon;
grant execute on function public.rate_card_fingerprint(uuid) to authenticated;

-- テンプレートと同じ数字のままの取引先の数（過去・予定の行も含む）
create function public.rate_template_same_count(p_id uuid)
  returns integer
  language sql
  stable
  set search_path = public
as $$
  select count(distinct a.customer_id)::integer
    from public.rate_cards c
    join public.rate_assignments a on a.rate_card_id = c.id
   where c.template_id = p_id
     and public.rate_card_fingerprint(c.id) = public.rate_card_fingerprint(p_id);
$$;
revoke execute on function public.rate_template_same_count(uuid) from public, anon;
grant execute on function public.rate_template_same_count(uuid) to authenticated;

-- -------------------------------------------------------------
-- ⑤ 取引先の画面で直した単価を保存する（security invoker ＝ 呼んだ人の RLS が効く）
-- -------------------------------------------------------------
create function public.save_customer_rate(
  p_assignment_id  uuid,    -- 直す元になった推移の行（どこの単価か・どのテンプレートかを引く）
  p_effective_from date,    -- この稼働日の分から。同じ日付の行があれば上書きする
  p_note           text,
  p_items          jsonb
)
  returns uuid
  language plpgsql
  set search_path = public
as $$
declare
  v_src  public.rate_assignments;
  v_base public.rate_cards;
  v_id   uuid;
  v_card uuid;
begin
  if not public.can_edit_rates() then
    raise exception '権限がありません' using errcode = '42501';
  end if;
  if jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception '単価の行がありません' using errcode = '23514';
  end if;

  select * into v_src from public.rate_assignments where id = p_assignment_id;
  if v_src.id is null then
    raise exception '元の単価が見つかりません' using errcode = 'P0002';
  end if;
  select * into v_base from public.rate_cards where id = v_src.rate_card_id;

  select id, rate_card_id into v_id, v_card
    from public.rate_assignments
   where customer_id = v_src.customer_id
     and site_id is not distinct from v_src.site_id
     and effective_from = p_effective_from
   for update;

  if v_id is null then
    insert into public.rate_cards (template_id, customized, terms)
    values (v_base.template_id, true, v_base.terms)
    returning id into v_card;
    insert into public.rate_assignments (customer_id, site_id, rate_card_id, effective_from, note)
    values (v_src.customer_id, v_src.site_id, v_card, p_effective_from, p_note)
    returning id into v_id;
  else
    update public.rate_cards
       set customized = true, template_id = v_base.template_id, terms = v_base.terms
     where id = v_card;
    delete from public.rate_card_items where rate_card_id = v_card;
    update public.rate_assignments
       set note = p_note, changed_at = now(), changed_by_name = public.my_display_name()
     where id = v_id;
  end if;

  insert into public.rate_card_items (rate_card_id, job, label, shift, day_kind, is_overtime, unit, amount, sort)
  select v_card, x.job, nullif(btrim(x.label), ''), x.shift, x.day_kind, x.is_overtime, x.unit, x.amount, x.sort
    from jsonb_to_recordset(p_items)
      as x(job text, label text, shift text, day_kind text, is_overtime boolean, unit text, amount integer, sort smallint);

  return v_id;
end;
$$;
revoke execute on function public.save_customer_rate(uuid, date, text, jsonb) from public, anon;
grant execute on function public.save_customer_rate(uuid, date, text, jsonb) to authenticated;

-- -------------------------------------------------------------
-- ⑥ テンプレートの保存。p_sync なら、直す前と同じ数字だった写しも同じ数字にする
-- -------------------------------------------------------------
drop function public.save_rate_card(uuid, text, text, text, jsonb);

create function public.save_rate_card(
  p_id     uuid,     -- null なら新しいテンプレートを作る
  p_name   text,
  p_terms  text,
  p_status text,
  p_items  jsonb,    -- [{job, label, shift, day_kind, is_overtime, unit, amount, sort}, ...]
  p_sync   boolean default false
)
  returns uuid
  language plpgsql
  set search_path = public
as $$
declare
  v_id     uuid;
  v_copies uuid[] := '{}';
begin
  if p_id is null then
    insert into public.rate_cards (name, terms, status)
    values (p_name, p_terms, p_status)
    returning id into v_id;
  else
    if p_sync then
      select coalesce(array_agg(c.id), '{}') into v_copies
        from public.rate_cards c
       where c.template_id = p_id
         and public.rate_card_fingerprint(c.id) = public.rate_card_fingerprint(p_id);
    end if;

    update public.rate_cards
       set name = p_name, terms = p_terms, status = p_status
     where id = p_id and template_id is null
    returning id into v_id;
    -- RLS で見えない・書けない場合も 0 行になる。黙って成功にしない
    if v_id is null then
      raise exception '単価表が見つからないか、書き換える権限がありません' using errcode = '42501';
    end if;
  end if;

  delete from public.rate_card_items where rate_card_id = v_id or rate_card_id = any (v_copies);

  insert into public.rate_card_items (rate_card_id, job, label, shift, day_kind, is_overtime, unit, amount, sort)
  select t.id, x.job, nullif(btrim(x.label), ''), x.shift, x.day_kind, x.is_overtime, x.unit, x.amount, x.sort
    from unnest(array_append(v_copies, v_id)) as t(id)
   cross join jsonb_to_recordset(coalesce(p_items, '[]'::jsonb))
      as x(job text, label text, shift text, day_kind text, is_overtime boolean, unit text, amount integer, sort smallint);

  update public.rate_cards set terms = p_terms where id = any (v_copies);
  update public.rate_assignments
     set changed_at = now(), changed_by_name = public.my_display_name()
   where rate_card_id = any (v_copies);

  return v_id;
end;
$$;
revoke execute on function public.save_rate_card(uuid, text, text, text, jsonb, boolean) from public, anon;
grant execute on function public.save_rate_card(uuid, text, text, text, jsonb, boolean) to authenticated;

comment on function public.save_rate_card(uuid, text, text, text, jsonb, boolean) is
  'テンプレートの名前・注記・状態と中身を1回で保存する。p_sync なら同じ数字のままの写しも直す（2026-12-31）';
comment on table public.rate_cards is
  '単価表。テンプレート（template_id 空）と、取引先・現場に付けた専用の写しの2種類（2026-12-31）';

-- -------------------------------------------------------------
-- 金額が1つでも変わっていたら全部戻す
-- -------------------------------------------------------------
do $$
declare
  v_diff integer;
begin
  with after_rows as (
    select a.id, i.job, i.label, i.shift, i.day_kind, i.is_overtime, i.unit, i.amount
      from public.rate_assignments a
      join public.rate_card_items i on i.rate_card_id = a.rate_card_id
  )
  select count(*) into v_diff from (
    (select * from _before except all select * from after_rows)
    union all
    (select * from after_rows except all select * from _before)
  ) d;
  if v_diff > 0 then
    raise exception '切り替えの前後で単価が % 件ちがいます。何も変えずに戻しました', v_diff;
  end if;
end;
$$;

commit;

-- -------------------------------------------------------------
-- 確認用：判定が ✅ なら入っている（割り当ての数＝専用の表の数）
-- 🔴 このあと supabase/checks/rls-audit.sql も流す（✅ 1行）
-- -------------------------------------------------------------
select case when s.assignments = s.copies and s.shared = 0 and s.functions = 4 then '✅' else '🔴' end as 判定, s.*
  from (select
    (select count(*) from public.rate_assignments)                          as assignments,
    (select count(*) from public.rate_cards where template_id is not null)  as copies,
    (select count(*) from public.rate_cards where template_id is null)      as templates,
    (select count(*) from public.rate_assignments a join public.rate_cards c on c.id = a.rate_card_id
      where c.template_id is null)                                          as shared,
    (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
        and proname in ('save_customer_rate', 'save_rate_card', 'rate_template_same_count', 'my_display_name')) as functions
  ) s;
