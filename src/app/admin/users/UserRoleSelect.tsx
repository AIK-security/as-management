// ロールの切り替え（2026-12-23 に「操作」列から「ロール」列へ移した）。
//
// 🔴 選んだらすぐ保存。未割当の人はここで付ける＝ログインできるようになる。
// 🔴 自分の行には出さない（呼ぶ側で文字だけにする。サーバ側でも止めている）。
"use client";

import { useState } from "react";
import { setUserRole } from "./actions";
import { callAction } from "@/lib/action-call";

export function UserRoleSelect({
  id,
  role,
  displayName,
}: {
  id: string;
  /** null＝profile が無い（ロール未割当） */
  role: string | null;
  displayName: string;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(next: string) {
    setPending(true);
    setError(null);
    const r = await callAction(() => setUserRole({ id, role: next, displayName }));
    setPending(false);
    if (!r.ok) setError(r.message);
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <select
        aria-label="ロール"
        value={role ?? ""}
        disabled={pending}
        onChange={(e) => change(e.target.value)}
        className={`t-meta h-6 rounded border bg-white px-1 transition-all duration-150 ease-in-out focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-50 ${
          role === null ? "border-amber-400 text-amber-700" : "border-slate-300 text-slate-700"
        }`}
      >
        {role === null && <option value="">未割当（選ぶ）</option>}
        <option value="office">事務</option>
        <option value="control">管制</option>
        <option value="admin">管理者</option>
      </select>
      {error && <span className="t-meta text-rose-700">{error}</span>}
    </div>
  );
}
