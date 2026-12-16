// Supabase の接続情報を読む。未設定なら**何が足りないか**を日本語で言って落とす。
//
// 🔴 これが無いと supabase-js の "supabaseUrl is required" だけが出る。
//   セットアップ直後や 3か月後の自分がこれを見ても、
//   「.env.local を作っていない」だと気づくまでに時間を溶かす（設計原則3）。
const SETUP_HINT =
  ".env.local が未設定です。.env.example をコピーし、" +
  "Supabase ダッシュボード > Project Settings > API の値を入れてください。" +
  "（README.md「セットアップ」参照）";

export function supabaseEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  const missing = [
    !url && "NEXT_PUBLIC_SUPABASE_URL",
    !anonKey && "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  ].filter(Boolean);

  if (missing.length > 0) {
    throw new Error(`環境変数が足りません: ${missing.join(", ")} / ${SETUP_HINT}`);
  }

  return { url: url!, anonKey: anonKey! };
}

/**
 * service_role キーを読む（2026-12-16・ユーザー管理のため）。
 *
 * 🔴 呼んでよいのは src/lib/supabase/admin.ts だけ。
 *   このキーは RLS を素通りし、ユーザーの作成・パスワードの書き換えまでできる。
 *   NEXT_PUBLIC_ を付けない＝ブラウザ向けの JS には入らない。
 */
export function serviceRoleKey() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) {
    throw new Error(
      "環境変数が足りません: SUPABASE_SERVICE_ROLE_KEY / ユーザー管理に要ります。" +
        "Supabase ダッシュボード > Project Settings > API の service_role key を入れてください" +
        "（手元は .env.local、本番は Vercel の環境変数）。",
    );
  }
  return key;
}
