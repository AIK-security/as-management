-- =============================================================
-- 内勤・管制に時刻を持たせる／研修に「新任」の印を足す（2026-12-11）
--
-- 🔴 なぜ要るか
--   べんり君では、内勤・管制は「得意先 ㈱And Security × 勤務 102 内勤」の1行で入れ、
--   **時刻を毎回書いている**（9月：延べ197人・8-17／9-18／9:15-16 休憩45／10-19／13-22 など）。
--   確認担当（美土路さん・12/10）の回答で、内勤は**給与計算で使っている**と分かった。
--   ShiftMax は勤怠・給与の道具なので、時刻の無い内勤は渡せない。
--   これまで内勤・管制は終日の行（kind='off'）で、時刻を持っていなかった。
--
-- 🔴 新任教育は研修の一種（2026-10-08・管制）。べんり君では 104 新任・勤務名「新任教育」で、
--   研修（103 教育・勤務名＝研修をした現場名）と番号が違う。区分は足さず、研修の行に印を持たせる。
--   新任教育は勤務名が現場名ではないので、**現場が無くても時刻があればよい**。
--
-- 🔴 列は研修（20261110000000_training_site.sql）の duty_start_* をそのまま使う。
--   planned_* は枠から DB が写す列で、重なりの判定に使っている（同ファイルの理由と同じ）。
-- =============================================================

alter table public.assignments
  add column if not exists is_new_hire boolean not null default false;

comment on column public.assignments.is_new_hire is
  '新任教育（2026-12-11）。研修（off_kind=training）の行だけが持つ。18列CSV では 104 新任・勤務名「新任教育」で出す。'
  '現場が無くても時刻があればよい';
comment on column public.assignments.duty_start_h is
  '研修・内勤・管制の開始（時）。研修はその現場の上下番時刻（2026-11-10）、内勤・管制は人ごと（2026-12-11）';

-- ① 現場を持てるのは研修だけ
alter table public.assignments
  drop constraint if exists assignments_duty_site_only_training;
alter table public.assignments
  add constraint assignments_duty_site_only_training check (
    duty_site_id is null
    or (kind = 'off' and off_kind = 'training')
  );

-- ② 時刻を持てるのは研修・内勤・管制だけ（ほかの休みや配置に紛れ込ませない）
alter table public.assignments
  drop constraint if exists assignments_duty_time_kinds;
alter table public.assignments
  add constraint assignments_duty_time_kinds check (
    (duty_start_h is null and duty_start_m is null
      and duty_end_h is null and duty_end_m is null
      and duty_break_min is null)
    or (kind = 'off' and off_kind in ('training', 'office', 'control'))
  );

-- ③ 時刻は揃って入るか、揃って空か。現場があるなら時刻も要る
alter table public.assignments
  drop constraint if exists assignments_duty_site_complete;
alter table public.assignments
  add constraint assignments_duty_site_complete check (
    (duty_start_h is null and duty_start_m is null
      and duty_end_h is null and duty_end_m is null
      and duty_break_min is null
      and duty_site_id is null)
    or (duty_start_h is not null and duty_start_m is not null
      and duty_end_h is not null and duty_end_m is not null
      and duty_break_min is not null)
  );

-- ④ 新任の印は研修の行だけ
alter table public.assignments
  drop constraint if exists assignments_new_hire_only_training;
alter table public.assignments
  add constraint assignments_new_hire_only_training check (
    not is_new_hire
    or (kind = 'off' and off_kind = 'training')
  );

-- 確認用 ①：4 が出れば制約がそろっている
select count(*) as duty_constraints
  from pg_constraint
 where conrelid = 'public.assignments'::regclass
   and conname in ('assignments_duty_site_only_training',
                   'assignments_duty_time_kinds',
                   'assignments_duty_site_complete',
                   'assignments_new_hire_only_training');

-- 確認用 ②：1 が出れば列ができている
select count(*) as new_hire_column
  from information_schema.columns
 where table_schema = 'public'
   and table_name = 'assignments'
   and column_name = 'is_new_hire';
