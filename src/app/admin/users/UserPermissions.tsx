// 個人ごとの権限の付け外し（2026-12-23）。
//
// 🔴 ふだんは「ロールどおり」か、変えたところだけを出す。全員ぶんのチェックを並べると、
//   誰が何を変えてあるのかが読み取れない。
"use client";

import { useState } from "react";
import { setUserPermissions } from "./actions";
import { callAction } from "@/lib/action-call";
import type { Permission } from "@/lib/permissions";

const BTN =
  "t-meta rounded border border-slate-300 px-1.5 py-0.5 text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50";

type Item = { key: Permission; label: string; short: string; byRole: boolean; allowed: boolean };

export function UserPermissions({ id, items }: { id: string; items: Item[] }) {
  const saved = items.filter((i) => i.allowed).map((i) => i.key);
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState<Permission[]>(saved);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const diff = items.filter((i) => i.allowed !== i.byRole);

  function toggle(key: Permission, on: boolean) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      // 直せるのに見られない、を作らない（DB 側でも同じように揃える）
      if ((key === "rates_edit" || key === "billing_edit") && on) next.add("rates_view");
      if (key === "rates_view" && !on) {
        next.delete("rates_edit");
        next.delete("billing_edit");
      }
      return [...next];
    });
  }

  async function save() {
    setPending(true);
    setError(null);
    const r = await callAction(() => setUserPermissions({ id, allowed: checked }));
    setPending(false);
    if (!r.ok) setError(r.message);
    else setOpen(false);
  }

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {diff.length === 0 && <span className="text-slate-500">ロールどおり</span>}
        {diff.map((i) => (
          <span key={i.key} className={`t-meta ${i.allowed ? "text-emerald-700" : "text-rose-700"}`}>
            {i.allowed ? "＋" : "－"}
            {i.short}
          </span>
        ))}
        <button type="button" className={BTN} onClick={() => setOpen(true)}>
          変える
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      {items.map((i) => {
        const on = checked.includes(i.key);
        return (
          <label key={i.key} className="flex items-center gap-1.5 text-slate-700">
            <input
              type="checkbox"
              checked={on}
              disabled={pending}
              onChange={(e) => toggle(i.key, e.target.checked)}
              className="accent-indigo-600"
            />
            {i.label}
            {on !== i.byRole && <span className="t-meta text-amber-600">ロールと違う</span>}
          </label>
        );
      })}
      <div className="mt-1 flex items-center gap-1">
        <button
          type="button"
          disabled={pending}
          onClick={save}
          className="t-meta rounded bg-indigo-600 px-1.5 py-0.5 text-white transition-all duration-150 ease-in-out hover:bg-indigo-700 disabled:opacity-50"
        >
          {pending ? "…" : "保存"}
        </button>
        <button
          type="button"
          disabled={pending}
          className={BTN}
          onClick={() => setChecked(items.filter((i) => i.byRole).map((i) => i.key))}
        >
          ロールどおりに戻す
        </button>
        <button
          type="button"
          disabled={pending}
          className={BTN}
          onClick={() => {
            setChecked(saved);
            setError(null);
            setOpen(false);
          }}
        >
          やめる
        </button>
      </div>
      {error && <span className="t-meta text-rose-700">{error}</span>}
    </div>
  );
}
