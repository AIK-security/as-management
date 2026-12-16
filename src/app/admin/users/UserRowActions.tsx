// ユーザー一覧の行ごとの操作（2026-12-16）。
//
// 🔴 window.confirm は使わない（2026-09-04 決定）。停止と再発行は、その場で確認帯に変わる。
// 🔴 自分の行では、停止・ロール変更・再発行を出さない（サーバ側でも止めている）。
"use client";

import { useState } from "react";
import Link from "next/link";
import { resetPassword, setDisplayName, setUserActive, setUserRole } from "./actions";
import { callAction } from "@/lib/action-call";
import { TempPasswordBox } from "./TempPasswordBox";

const BTN =
  "t-meta rounded border border-slate-300 px-1.5 py-0.5 text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50";

type Asking = null | "stop" | "reset" | "name";

export function UserRowActions({
  id,
  isMe,
  role,
  displayName,
  active,
}: {
  id: string;
  isMe: boolean;
  /** null＝profile が無い（ロール未割当） */
  role: string | null;
  displayName: string;
  active: boolean;
}) {
  const [asking, setAsking] = useState<Asking>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ email: string; tempPassword: string } | null>(null);
  const [name, setName] = useState(displayName);

  async function run(fn: () => Promise<{ ok: true } | { ok: false; message: string }>) {
    setPending(true);
    setError(null);
    const r = await callAction(fn);
    setPending(false);
    if (!r.ok) setError(r.message);
    else setAsking(null);
  }

  if (issued) {
    return <TempPasswordBox {...issued} onClose={() => setIssued(null)} />;
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        {/* ロール：選んだらすぐ保存。未割当の人はここで付ける＝ログインできるようになる */}
        {!isMe && (
          <select
            aria-label="ロール"
            value={role ?? ""}
            disabled={pending}
            onChange={(e) =>
              run(() => setUserRole({ id, role: e.target.value, displayName: name }))
            }
            className="t-meta h-6 rounded border border-slate-300 bg-white px-1 text-slate-700 transition-all duration-150 ease-in-out focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          >
            {role === null && <option value="">ロールを選ぶ</option>}
            <option value="office">事務</option>
            <option value="control">管制</option>
            <option value="admin">管理者</option>
          </select>
        )}

        {role !== null && asking !== "name" && (
          <button type="button" className={BTN} onClick={() => setAsking("name")}>
            名前
          </button>
        )}

        {!isMe && role !== null && asking === null && (
          <>
            <button type="button" className={BTN} onClick={() => setAsking("reset")}>
              仮パスワードを再発行
            </button>
            {active ? (
              <button type="button" className={BTN} onClick={() => setAsking("stop")}>
                停止
              </button>
            ) : (
              <button
                type="button"
                disabled={pending}
                className={BTN}
                onClick={() => run(() => setUserActive({ id, active: true }))}
              >
                再開
              </button>
            )}
          </>
        )}

        {isMe && (
          <Link href="/account" className={BTN}>
            パスワード変更
          </Link>
        )}
      </div>

      {asking === "name" && (
        <span className="inline-flex items-center gap-1">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="t-meta h-6 w-32 rounded border border-slate-300 px-1.5 text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => setDisplayName({ id, displayName: name }))}
            className="t-meta rounded bg-indigo-600 px-1.5 py-0.5 text-white transition-all duration-150 ease-in-out hover:bg-indigo-700 disabled:opacity-50"
          >
            {pending ? "…" : "保存"}
          </button>
          <button
            type="button"
            className={BTN}
            onClick={() => {
              setName(displayName);
              setAsking(null);
            }}
          >
            やめる
          </button>
        </span>
      )}

      {asking === "stop" && (
        <span className="inline-flex items-center gap-1">
          <span className="t-meta text-slate-600">ログインできなくなります。</span>
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => setUserActive({ id, active: false }))}
            className="t-meta rounded bg-rose-600 px-1.5 py-0.5 text-white transition-all duration-150 ease-in-out hover:bg-rose-700 disabled:opacity-50"
          >
            {pending ? "…" : "止める"}
          </button>
          <button type="button" className={BTN} onClick={() => setAsking(null)}>
            やめる
          </button>
        </span>
      )}

      {asking === "reset" && (
        <span className="inline-flex items-center gap-1">
          <span className="t-meta text-slate-600">今のパスワードは使えなくなります。</span>
          <button
            type="button"
            disabled={pending}
            onClick={async () => {
              setPending(true);
              setError(null);
              const r = await callAction(() => resetPassword({ id }));
              setPending(false);
              if (!r.ok) {
                setError(r.message);
                return;
              }
              setAsking(null);
              setIssued({ email: r.email, tempPassword: r.tempPassword });
            }}
            className="t-meta rounded bg-amber-600 px-1.5 py-0.5 text-white transition-all duration-150 ease-in-out hover:bg-amber-700 disabled:opacity-50"
          >
            {pending ? "…" : "再発行する"}
          </button>
          <button type="button" className={BTN} onClick={() => setAsking(null)}>
            やめる
          </button>
        </span>
      )}

      {error && <span className="t-meta text-rose-700">{error}</span>}
    </div>
  );
}
