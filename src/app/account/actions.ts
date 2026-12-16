// 自分のパスワードを変える（2026-12-16）。
//
// 🔴 今のパスワードを必ず確かめる。
//   ログインしたまま席を離れた画面から、他人がパスワードを変えて乗っ取れないようにする。
//   確かめは Cookie を持たない使い捨てのクライアントで行う（ログイン中のセッションを差し替えないため）。
//
// 🔴 書き換えは service_role（auth.admin.updateUserById）で行う。
//   本人のセッションの updateUser() は、Supabase の「Secure password change」を有効にすると
//   ログインから24時間を過ぎたセッションで再認証（メールのコード）を求める。
//   このシステムはメールを送らない（パスワードを忘れたら管理者が再発行する・12/16 決定）ので、
//   設定に左右されない経路にしておく。本人確認は上の「今のパスワード」で済んでいる。
"use server";

import { getSessionProfile } from "@/lib/auth";
import { createAdminClient, createStatelessClient } from "@/lib/supabase/admin";
import { PASSWORD_MIN_LENGTH } from "@/lib/password";

export type ChangePasswordResult = { ok: true } | { ok: false; message: string };

export async function changePassword(input: {
  current: string;
  next: string;
  confirm: string;
}): Promise<ChangePasswordResult> {
  const { user, profile } = await getSessionProfile();
  if (!user?.email) return { ok: false, message: "ログインし直してください。" };
  if (!profile || !profile.is_active) return { ok: false, message: "このアカウントは使えません。" };

  if (input.next.length < PASSWORD_MIN_LENGTH) {
    return { ok: false, message: `新しいパスワードは${PASSWORD_MIN_LENGTH}文字以上にしてください。` };
  }
  if (input.next !== input.confirm) {
    return { ok: false, message: "新しいパスワード（確認）が一致しません。" };
  }
  if (input.next === input.current) {
    return { ok: false, message: "今のパスワードと違うものにしてください。" };
  }

  const check = await createStatelessClient().auth.signInWithPassword({
    email: user.email,
    password: input.current,
  });
  if (check.error) return { ok: false, message: "今のパスワードが違います。" };

  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(user.id, { password: input.next });
  if (error) {
    // weak_password … Supabase 側のパスワード条件（文字数・漏えい済みの判定など）に当たった
    if (error.code === "weak_password") {
      return { ok: false, message: "このパスワードは使えません。もっと長いもの・推測されにくいものにしてください。" };
    }
    return { ok: false, message: `変更できませんでした（${error.message}）` };
  }

  // 🔴 仮パスワードの印を下ろす。本人は profiles を書けない（RLS）ので service_role で。
  if (profile.must_change_password) {
    const { error: flagError } = await admin
      .from("profiles")
      .update({ must_change_password: false })
      .eq("id", user.id);
    if (flagError) {
      return {
        ok: false,
        message: `パスワードは変わりましたが、画面の切り替えに失敗しました。管理者に連絡してください（${flagError.message}）`,
      };
    }
  }

  return { ok: true };
}
