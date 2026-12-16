// パスワード変更（2026-12-16）。全員が使う。
//
// 🔴 requireStaff() を通さない。
//   仮パスワードの人は requireStaff() がここへ送ってくるので、通すと行ったり来たりになる。
//   代わりに「ログインしていて・ロールがあり・停止されていない」をここで見る。
//
// 🔴 サイドバー（AppShell）を出さない。仮パスワードの人は他の画面へ行けないため、
//   行き先を並べても押せば戻ってくるだけになる。ログイン画面と同じ1枚の画面にする。
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/auth";
import { logout } from "@/app/login/actions";
import { PASSWORD_MIN_LENGTH } from "@/lib/password";
import { ChangePasswordForm } from "./ChangePasswordForm";

export const metadata = { title: "パスワード変更 | AS 管制" };

export default async function AccountPage() {
  const { user, profile } = await getSessionProfile();
  if (!user) redirect("/login");
  if (!profile) redirect("/no-access");
  if (!profile.is_active) redirect("/no-access?reason=inactive");

  const forced = profile.must_change_password;

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-6">
      <main className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <h1 className="text-base font-semibold tracking-tight text-slate-900">パスワード変更</h1>
        <p className="t-meta mt-1 text-slate-500">
          {profile.display_name ?? "（氏名未設定）"}
          {user.email && <span className="ml-2">{user.email}</span>}
        </p>

        {forced && (
          <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] leading-snug text-amber-800">
            管理者が発行した仮パスワードでログインしています。
            ご自身で決めたパスワードに変えてから、お使いください。
          </p>
        )}

        <ChangePasswordForm minLength={PASSWORD_MIN_LENGTH} forced={forced} />

        <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-3">
          {forced ? (
            <span />
          ) : (
            <Link
              href="/board"
              className="t-meta text-indigo-700 transition-all duration-150 ease-in-out hover:underline"
            >
              ← 戻る
            </Link>
          )}
          <form action={logout}>
            <button
              type="submit"
              className="t-meta rounded-md border border-slate-300 px-2 py-1 text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100"
            >
              ログアウト
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
