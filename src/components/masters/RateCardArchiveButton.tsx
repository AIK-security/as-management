// 単価表の一覧の［アーカイブ］［戻す］（2026-12-29）。事務・管理者にだけ出す。
//
// 🔴 確認は挟まない。押しても単価は変わらず、［アーカイブ済み］からいつでも戻せるため。
// 🔴 使用中の表には押せない形で出す。守りは Server Action（setRateCardArchived）で同じ数え方をする。
"use client";

import { useState } from "react";
import { setRateCardArchived } from "@/app/masters/rates/actions";
import { callAction } from "@/lib/action-call";

export function RateCardArchiveButton({
  id,
  archived,
  inUse,
}: {
  id: string;
  archived: boolean;
  /** 使用中の取引先がある */
  inUse: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blocked = !archived && inUse;

  return (
    <>
      <button
        type="button"
        disabled={pending || blocked}
        title={blocked ? "使用中の取引先があるためアーカイブできません" : undefined}
        onClick={async () => {
          setPending(true);
          setError(null);
          const r = await callAction(() => setRateCardArchived({ id, archived: !archived }));
          setPending(false);
          if (!r.ok) setError(r.message);
        }}
        className="ml-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white"
      >
        {pending ? "…" : archived ? "戻す" : "アーカイブ"}
      </button>
      {error && <span className="ml-2 text-[12px] font-medium text-rose-700">{error}</span>}
    </>
  );
}
