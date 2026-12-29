// あかさたなの1行ぶん。見出しを押すと開き、もう一度押すと閉じる（取引先単価の左の一覧・2026-12-18 柴山）。
//
// 🔴 既定は閉じる。ただし呼ぶ側が initialOpen を立てた行（開いている取引先の行・検索に当たった行）は開いて出す。
//   閉じたままだと検索しても何も見えないため。
// 🔴 中身（行の Link）はサーバで描いて children で受ける。ここは開閉だけを持つ
"use client";

import { useState } from "react";

export function KanaGroup({
  label,
  suffix = "行",
  count,
  initialOpen = false,
  children,
}: {
  label: string;
  /** 見出しの後ろ。あかさたな以外のまとまりでは空にする */
  suffix?: string;
  count: number;
  initialOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(initialOpen);
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-left text-xs font-semibold text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100"
      >
        <span className={`inline-block w-3 text-slate-400 transition-transform duration-150 ${open ? "rotate-90" : ""}`}>▶</span>
        <span className="flex-1">{label}{suffix}</span>
        <span className="font-medium tabular-nums text-slate-400">{count}</span>
      </button>
      {open && <ul>{children}</ul>}
    </li>
  );
}
