// service_role の Supabase クライアント（2026-12-16・ユーザー管理のため）。
//
// 🔴 これは RLS を素通りする「マスターキー」。使い方を2つに限る。
//   1. Auth の管理 API（ユーザーの作成・一覧・パスワードの書き換え）
//      ─ これらは service_role でしか呼べない
//   2. profiles.must_change_password を下ろす（本人は自分の行を書けないため）
//   テーブルの読み書きは、これまでどおり利用者のクライアント（RLS が効く）で行う。
//
// 🔴 呼ぶ前に必ず requireRole("admin")（2 は本人確認のあと）。
//   Server Action は URL であり、画面にボタンが無いことは守りにならない。
//
// 🔴 Cookie を持たせない（persistSession: false）。利用者のセッションと混ざらないようにする。
import "server-only";
import { createClient } from "@supabase/supabase-js";
import { serviceRoleKey, supabaseEnv } from "./env";

export function createAdminClient() {
  const { url } = supabaseEnv();
  return createClient(url, serviceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/**
 * 本人確認用の使い捨てクライアント（anon キー・Cookie なし）。
 * パスワード変更の前に「今のパスワード」が合っているかを確かめるのに使う。
 * 🔴 利用者の Cookie のクライアントで signIn すると、ログイン中のセッションが差し替わるため分ける。
 */
export function createStatelessClient() {
  const { url, anonKey } = supabaseEnv();
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
