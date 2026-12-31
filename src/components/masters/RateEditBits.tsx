// 取引先単価の書き換え部品（2026-12-16）。事務・管理者にだけ出す。
//
// 🔴 出し分けは見た目の整理。守りは Server Action の requireRole と RLS（can_edit_rates）。
// 🔴 window.confirm は使わない（2026-09-04 決定）。消すときはその場で確認帯に変わる。
"use client";

import { useState } from "react";
import { addRateAssignment, deleteRateAssignment, setRateExemption } from "@/app/masters/rates/actions";
import { callAction } from "@/lib/action-call";
import { FIELD, Field, Notice } from "@/components/masters/FormBits";
import type { RateCardOption } from "@/lib/rates";

const BTN =
  "rounded-md border border-slate-300 bg-white px-2 py-1 text-[12px] font-medium text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100 disabled:opacity-50";
const PRIMARY =
  "h-9 rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white transition-all duration-150 ease-in-out hover:bg-indigo-700 disabled:opacity-50";

/** ［テンプレートから付ける］─ テンプレートと「○月○日稼働分から」を選んで付ける。推移に1行増える */
export function RateAssignForm({
  customerId,
  sites,
  cards,
  today,
  defaultSiteId = "",
  label = "テンプレートから付ける",
}: {
  customerId: string;
  sites: { id: string; name: string }[];
  cards: RateCardOption[];
  today: string;
  /** 現場の欄から開いたとき、その現場を選んでおく */
  defaultSiteId?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [siteId, setSiteId] = useState(defaultSiteId);
  const [cardId, setCardId] = useState("");
  const [from, setFrom] = useState(today);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className={BTN} onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const r = await callAction(() =>
      addRateAssignment({ customerId, siteId: siteId || null, cardId, effectiveFrom: from, note }),
    );
    setPending(false);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    setOpen(false);
    setCardId("");
    setNote("");
  }

  return (
    <form
      onSubmit={submit}
      className="mt-1 flex w-[44rem] max-w-full flex-col gap-2 rounded-md border border-indigo-200 bg-indigo-50/40 p-2.5"
    >
      {error && <Notice kind="error">{error}</Notice>}
      <div className="grid grid-cols-[12rem_1fr_10rem] gap-2">
        <Field label="どこに">
          <select value={siteId} onChange={(e) => setSiteId(e.target.value)} className={FIELD}>
            <option value="">取引先全体</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                現場：{s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="テンプレート" hint="（）は日勤・平日の交通誘導">
          <select required value={cardId} onChange={(e) => setCardId(e.target.value)} className={FIELD}>
            <option value="">選んでください</option>
            {cards.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.headline != null ? `（${c.headline.toLocaleString("ja-JP")}）` : ""}
              </option>
            ))}
          </select>
        </Field>
        <Field label="この稼働日の分から">
          <input type="date" required value={from} onChange={(e) => setFrom(e.target.value)} className={FIELD} />
        </Field>
      </div>
      <Field label="メモ" hint="例：26年3月請求書に新単価同封済み">
        <input value={note} onChange={(e) => setNote(e.target.value)} className={FIELD} />
      </Field>
      <p className="text-[11px] font-medium leading-snug text-slate-500">
        今までの単価は推移に残り、この日から切り替わります。付けたあとは、［編集］でこの取引先だけの数字に直せます。
      </p>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          className={BTN}
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
        >
          やめる
        </button>
        <button type="submit" disabled={pending} className={PRIMARY}>
          {pending ? "保存中…" : "付ける"}
        </button>
      </div>
    </form>
  );
}

/** 推移の1行を消す（間違って付けたとき用） */
export function RateAssignmentDeleteButton({ id }: { id: string }) {
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (error) return <span className="text-[11px] font-medium text-rose-700">{error}</span>;
  if (!asking) {
    return (
      <button
        type="button"
        onClick={() => setAsking(true)}
        className="rounded border border-slate-300 px-1.5 py-0.5 text-[11px] font-medium text-slate-500 transition-all duration-150 ease-in-out hover:bg-slate-100 hover:text-slate-800"
      >
        消す
      </button>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <button
        type="button"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          const r = await callAction(() => deleteRateAssignment({ id }));
          setPending(false);
          if (!r.ok) setError(r.message);
        }}
        className="rounded bg-rose-600 px-1.5 py-0.5 text-[11px] font-medium text-white transition-all duration-150 ease-in-out hover:bg-rose-700 disabled:opacity-50"
      >
        {pending ? "…" : "消す"}
      </button>
      <button
        type="button"
        onClick={() => setAsking(false)}
        className="rounded border border-slate-300 px-1.5 py-0.5 text-[11px] font-medium text-slate-500 transition-all duration-150 ease-in-out hover:bg-slate-100"
      >
        やめる
      </button>
    </span>
  );
}

/**
 * 「単価不要」の印（2026-12-18・呼び名は柴山が選んだ）。単価の無い取引先を開いたときだけ出す。
 * 🔴 付けると［単価なし］から消える。［解除］まで、新しい案件が入っても出し直さない
 */
export function RateExemptionControl({
  customerId,
  exemption,
}: {
  customerId: string;
  /** 付いていればその中身。null なら付いていない */
  exemption: { note: string | null } | null;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(exempt: boolean) {
    setPending(true);
    setError(null);
    const r = await callAction(() => setRateExemption({ customerId, exempt, note }));
    setPending(false);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    setOpen(false);
    setNote("");
  }

  if (exemption) {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[13px] text-slate-700">
          <span className="rounded bg-slate-200 px-1.5 text-[11px] font-semibold text-slate-600">単価不要</span>
          <span className="min-w-0 flex-1">{exemption.note ?? "（理由のメモなし）"}</span>
          <button type="button" className={BTN} disabled={pending} onClick={() => run(false)}>
            {pending ? "…" : "解除"}
          </button>
        </div>
        {error && <Notice kind="error">{error}</Notice>}
      </div>
    );
  }

  if (!open) {
    return (
      <button type="button" className={BTN} onClick={() => setOpen(true)}>
        単価不要にする
      </button>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void run(true);
      }}
      className="flex flex-col gap-2 rounded-md border border-slate-200 p-2"
    >
      <p className="text-[12px] leading-snug text-slate-500">
        ［単価なし］の一覧に出なくなります。新しい案件が入っても、［解除］するまで出ません。
      </p>
      <Field label="理由のメモ（任意）">
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：社内研修のため" className={FIELD} />
      </Field>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className={PRIMARY}>
          {pending ? "…" : "単価不要にする"}
        </button>
        <button type="button" className={BTN} onClick={() => setOpen(false)}>
          やめる
        </button>
      </div>
    </form>
  );
}
