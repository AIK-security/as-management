// ユーザー管理の書き込み（2026-12-16）。管理者だけ。
//
// 🔴 認可は3枚重ね。ここは2枚目の関門（requireRole("admin")）。
//   profiles の RLS も変更系は is_admin() に限ってある（20260901000000_auth_roles.sql）。
//   Auth の管理 API（作成・パスワードの書き換え）は service_role でしか呼べないので、
//   **関門を通ったあとでだけ** createAdminClient() を作る。
//
// 🔴 ユーザーは削除しない。止める（is_active=false）。
//   profiles.id は auth.users へ on delete cascade のため、消すと監査の追跡が切れる（README §5）。
//
// 🔴 自分自身は止めない・ロールを下げない・ここから再発行しない。
//   管理者が自分を締め出すと、画面から戻す手段が無くなる（SQL Editor でしか直せない）。
"use server";

import { refresh } from "next/cache";
import { requireRole, type Role } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPermission } from "@/lib/permissions";
import { generateTempPassword } from "@/lib/password";

export type UserActionResult = { ok: true } | { ok: false; message: string };
/** 仮パスワードを返す操作。🔴 画面に一度だけ出す。どこにも保存しない。 */
export type TempPasswordResult =
  | { ok: true; email: string; tempPassword: string }
  | { ok: false; message: string };

const ROLES: readonly Role[] = ["control", "office", "admin"];

function isRole(v: string): v is Role {
  return (ROLES as readonly string[]).includes(v);
}

/** ユーザーを追加する。仮パスワードを作って返す。 */
export async function createUser(input: {
  email: string;
  displayName: string;
  role: string;
}): Promise<TempPasswordResult> {
  await requireRole("admin");

  const email = input.email.trim().toLowerCase();
  const displayName = input.displayName.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, message: "メールアドレスの形が正しくありません。" };
  }
  if (!displayName) return { ok: false, message: "名前を入れてください。" };
  if (!isRole(input.role)) return { ok: false, message: "ロールを選んでください。" };

  const tempPassword = generateTempPassword();
  const admin = createAdminClient();
  // 🔴 user_metadata に role を入れると、招待トリガー（handle_new_user）が profiles を作る。
  //   ダッシュボードから作ったときと違い、SQL でロールを付ける2手目が要らない。
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: tempPassword,
    email_confirm: true, // 確認メールを挟まない（このシステムはメールを送らない）
    user_metadata: { role: input.role, display_name: displayName },
  });
  if (error || !data.user) {
    if (error?.code === "email_exists") {
      return { ok: false, message: "このメールアドレスはもう登録されています。一覧から探してください。" };
    }
    return { ok: false, message: `追加できませんでした（${error?.message ?? "不明"}）` };
  }

  // 仮パスワードの印を立てる（管理者の RLS で書ける）
  const supabase = await createClient();
  const { error: flagError } = await supabase
    .from("profiles")
    .update({ must_change_password: true })
    .eq("id", data.user.id);
  if (flagError) {
    // ユーザーはできている。仮パスワードは返すが、印が立っていないことを伝える
    refresh();
    return {
      ok: false,
      message: `追加はできましたが、初回のパスワード変更の設定に失敗しました。一覧から「仮パスワードを再発行」してください（${flagError.message}）`,
    };
  }

  refresh();
  return { ok: true, email, tempPassword };
}

/** ロールを変える。profile が無い人（ダッシュボードで作っただけの人）には付ける。 */
export async function setUserRole(input: {
  id: string;
  role: string;
  displayName: string;
}): Promise<UserActionResult> {
  const { user } = await requireRole("admin");
  if (!isRole(input.role)) return { ok: false, message: "ロールを選んでください。" };
  if (input.id === user.id && input.role !== "admin") {
    return { ok: false, message: "自分のロールは下げられません（管理者がいなくなるのを防ぐため）。" };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .upsert(
      { id: input.id, role: input.role, display_name: input.displayName.trim() || null },
      { onConflict: "id" },
    );
  if (error) return { ok: false, message: `変更できませんでした（${error.message}）` };

  refresh();
  return { ok: true };
}

/**
 * 個人の権限を保存する。チェックの付いた権限を渡す。
 * 🔴 ロールの初期値との差だけを DB が残す（set_profile_permissions）。
 */
export async function setUserPermissions(input: { id: string; allowed: string[] }): Promise<UserActionResult> {
  await requireRole("admin");
  if (!input.allowed.every(isPermission)) return { ok: false, message: "権限の指定が正しくありません。" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_profile_permissions", {
    p_profile_id: input.id,
    p_allowed: input.allowed,
  });
  if (error) return { ok: false, message: `変更できませんでした（${error.message}）` };

  refresh();
  return { ok: true };
}

/** 名前を変える。 */
export async function setDisplayName(input: { id: string; displayName: string }): Promise<UserActionResult> {
  await requireRole("admin");
  const displayName = input.displayName.trim();
  if (!displayName) return { ok: false, message: "名前を入れてください。" };

  const supabase = await createClient();
  const { error } = await supabase.from("profiles").update({ display_name: displayName }).eq("id", input.id);
  if (error) return { ok: false, message: `変更できませんでした（${error.message}）` };

  refresh();
  return { ok: true };
}

/** 停止・再開。削除はしない。 */
export async function setUserActive(input: { id: string; active: boolean }): Promise<UserActionResult> {
  const { user } = await requireRole("admin");
  if (input.id === user.id && !input.active) {
    return { ok: false, message: "自分自身は止められません。" };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("profiles").update({ is_active: input.active }).eq("id", input.id);
  if (error) return { ok: false, message: `変更できませんでした（${error.message}）` };

  refresh();
  return { ok: true };
}

/** 仮パスワードを再発行する（パスワードを忘れた人のため）。 */
export async function resetPassword(input: { id: string }): Promise<TempPasswordResult> {
  const { user } = await requireRole("admin");
  if (input.id === user.id) {
    return { ok: false, message: "自分のパスワードは「パスワード変更」から変えてください。" };
  }

  const tempPassword = generateTempPassword();
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.updateUserById(input.id, { password: tempPassword });
  if (error || !data.user) {
    return { ok: false, message: `再発行できませんでした（${error?.message ?? "不明"}）` };
  }

  const supabase = await createClient();
  const { error: flagError } = await supabase
    .from("profiles")
    .update({ must_change_password: true })
    .eq("id", input.id);
  if (flagError) {
    return {
      ok: false,
      message: `パスワードは変わりましたが、初回のパスワード変更の設定に失敗しました。もう一度再発行してください（${flagError.message}）`,
    };
  }

  refresh();
  return { ok: true, email: data.user.email ?? "", tempPassword };
}
