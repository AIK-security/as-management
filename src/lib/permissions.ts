// 個人ごとの権限（2026-12-23）。画面に出す名前だけを持つ。
//
// 🔴 ロールごとの初期値はここに書かない。DB の permissions.default_roles が正
//   （20261223000000_user_permissions.sql）。写しを作ると、片方だけ直して食い違う。
// 🔴 権限を足すときは、DB の permissions に1行足して、ここにも名前を足す。
//
// サーバとブラウザの両方から読むので "server-only" は付けない（判定そのものは auth.ts と RLS）。

export type Permission = "board" | "sites" | "guards" | "import" | "rates_view" | "rates_edit" | "billing_edit";

/** 並びは画面に出す順 */
export const PERMISSIONS: readonly { key: Permission; label: string; short: string }[] = [
  { key: "board", label: "配置・休み・連絡を編集", short: "配置" },
  { key: "sites", label: "取引先・現場を編集", short: "取引先・現場" },
  { key: "guards", label: "隊員・NG を編集", short: "隊員・NG" },
  { key: "import", label: "CSV を取り込む", short: "取込" },
  { key: "rates_view", label: "単価を見る", short: "単価を見る" },
  { key: "rates_edit", label: "単価・請求情報を編集", short: "単価を編集" },
  { key: "billing_edit", label: "請求先・工事件名を編集", short: "請求先を編集" },
];

export function isPermission(v: string): v is Permission {
  return PERMISSIONS.some((p) => p.key === v);
}
