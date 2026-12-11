-- =============================================================
-- 休み・内勤・研修など現場以外の行に「入れた画面の管轄」を持たせる（2026-12-11）
--
-- 🔴 なぜ要るか
--   18列CSV（べんり君への引き渡し）は管轄ごとに出す。現場の行は枠の管轄で決まるが、
--   現場以外の行（kind='off'）は枠を持たないので、これまで**隊員の管轄**で絞っていた。
--   ところが 9/1 のべんり君では、神奈川（40）の隊員の内勤が**東京で**送られていた。
--   同じ人が日によって別の管轄で働くのはふつう（応援）なので、
--   「隊員の管轄」ではなく「どの管轄の画面で入れたか」で持つ（2026-12-11・柴山）。
--
-- 🔴 アプリが渡さなかったときは DB が隊員の管轄で埋める（トリガー）。
--   ・休みの画面は全管轄を1枚で見るため、画面の管轄が無い
--   ・この列を知らない古いコード（デプロイ前の本番）が入れても落ちない
--   今ある行も同じ規則で埋める（＝これまでの18列と同じ結果になる）。
-- =============================================================

alter table public.assignments
  add column if not exists off_jurisdiction_id uuid references public.jurisdictions (id);

comment on column public.assignments.off_jurisdiction_id is
  '現場以外の行（kind=off）を入れた画面の管轄（2026-12-11）。18列CSV はこの管轄で出す。'
  '渡されなければトリガーが隊員の管轄で埋める';

-- 現場以外の行だけが持つ
alter table public.assignments
  drop constraint if exists assignments_off_jurisdiction_only_off;
alter table public.assignments
  add constraint assignments_off_jurisdiction_only_off check (
    off_jurisdiction_id is null or kind = 'off'
  );

create or replace function public.assignments_fill_off_jurisdiction()
  returns trigger
  language plpgsql
  set search_path = public
as $$
begin
  if new.kind = 'off' and new.off_jurisdiction_id is null then
    select g.jurisdiction_id into new.off_jurisdiction_id
      from public.guards g
     where g.id = new.guard_id;
  end if;
  return new;
end;
$$;

drop trigger if exists assignments_fill_off_jurisdiction_trg on public.assignments;
create trigger assignments_fill_off_jurisdiction_trg
  before insert on public.assignments
  for each row
  execute function public.assignments_fill_off_jurisdiction();

comment on function public.assignments_fill_off_jurisdiction() is
  '現場以外の行の管轄が渡されなければ、隊員の管轄で埋める（2026-12-11）';

-- 今ある行を隊員の管轄で埋める（これまでの18列の絞り方と同じ結果）
update public.assignments a
   set off_jurisdiction_id = g.jurisdiction_id
  from public.guards g
 where g.id = a.guard_id
   and a.kind = 'off'
   and a.off_jurisdiction_id is null;

-- 確認用 ①：0 が出れば、管轄の無い現場以外の行は残っていない
select count(*) as off_rows_without_jurisdiction
  from public.assignments
 where kind = 'off'
   and off_jurisdiction_id is null;

-- 確認用 ②：1 が出ればトリガーがある
select count(*) as off_jurisdiction_trigger
  from pg_trigger
 where tgname = 'assignments_fill_off_jurisdiction_trg';
