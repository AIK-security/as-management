-- =============================================================
-- 仮パスワードの人に、最初にパスワードを変えてもらう印（2026-12-16）
--
-- 🔴 なぜ要るのか
--   アカウントの追加・パスワードの再発行は管理者が画面から行い、仮パスワードを本人に伝える。
--   そのままだと**管理者が本人のパスワードを知ったまま**になる。
--   この印が立っている人は、どの画面を開いても先に /account（パスワード変更）へ送られる。
--
-- 🔴 印を下ろすのはサーバ（service_role）だけ。
--   profiles の update は RLS で管理者に限ってあり、本人は自分の行を書けない。
--   本人がパスワードを変えた直後に、サーバが service_role で下ろす（src/app/account/actions.ts）。
--   → 本人が API を直接叩いて「変えずに印だけ下ろす」ことはできない。
--
-- 既存の人は false（今使っている3名は、自分で決めたパスワードのまま）。
-- =============================================================

alter table public.profiles
  add column must_change_password boolean not null default false;

comment on column public.profiles.must_change_password is
  'true なら仮パスワード。ログイン後、先にパスワード変更の画面へ送る。下ろすのはサーバ（service_role）のみ。';

-- 確認（本番で流したあと）：列が足され、全員 false であること
-- select count(*) as 全員, count(*) filter (where must_change_password) as 仮パスワード from public.profiles;
--   → 全員＝今の人数（3）・仮パスワード＝0
