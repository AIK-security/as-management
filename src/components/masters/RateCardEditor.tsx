// 単価表（テンプレート）の編集フォーム（2026-12-16・2026-12-31 テンプレート化）。事務・管理者だけ。
//
// 🔴 ここを直しても、すでに付けた取引先の単価は変わらない（付けたときに専用の写しになっている）。
//   写し間違いを直すときだけ、チェックを入れると「同じ数字のままの取引先」も過去の分まで一緒に直る。
"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { saveRateCard } from "@/app/masters/rates/actions";
import { callAction } from "@/lib/action-call";
import { FIELD, Field, Section } from "@/components/masters/FormBits";
import { RateCardGrid } from "@/components/masters/RateCardGrid";
import { RateRowsTable, fromItem, parseAmount, toGridItems, toInputs, type RateRow } from "@/components/masters/RateRowsTable";
import type { RateCard, RateCardItem } from "@/lib/rate-labels";

export function RateCardEditor({
  initial,
  sameCount,
}: {
  initial: {
    id: string | null;
    name: string;
    terms: string;
    status: "active" | "inactive";
    items: RateCardItem[];
  };
  sameCount: number;
}) {
  const router = useRouter();
  const [name, setName] = useState(initial.name);
  const [terms, setTerms] = useState(initial.terms);
  // アーカイブの出し入れは一覧で行う（2026-12-29）。ここでは今の状態のまま保存する
  const status = initial.status;
  const [rows, setRows] = useState<RateRow[]>(() => initial.items.map(fromItem));
  const [sync, setSync] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const canSync = initial.id !== null && sameCount > 0;

  // プレビュー：金額が読める行だけで格子を組む
  const preview: RateCard = useMemo(
    () => ({
      id: "preview",
      name,
      terms: terms || null,
      status,
      template_id: null,
      customized: false,
      items: toGridItems(rows.filter((r) => !Number.isNaN(parseAmount(r.amount))), "preview"),
    }),
    [rows, name, terms, status],
  );

  async function save() {
    setError(null);
    const parsed = toInputs(rows);
    if ("message" in parsed) {
      setError(parsed.message);
      return;
    }
    setPending(true);
    const res = await callAction(() => saveRateCard({ id: initial.id, name, terms, status, items: parsed.items, sync }));
    setPending(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setSaved(true);
    setSync(false);
    if (initial.id === null) router.replace(`/masters/rates/cards/${res.id}`);
  }

  return (
    <div className="flex flex-col gap-3">
      {canSync && (
        <p className="rounded-md border border-slate-200 bg-white px-3 py-2 text-[13px] leading-snug text-slate-600">
          テンプレートを直しても、すでに付けた取引先の単価は変わりません。写し間違いを直すときは、下のチェックを入れると、
          同じ数字のままの {sameCount} 社も一緒に直ります。
        </p>
      )}

      <Section title="表の名前・注記">
        <Field label="表の名前" hint="例：標準 24（見積書）">
          <input value={name} onChange={(e) => { setName(e.target.value); setSaved(false); }} className={FIELD} />
        </Field>
        <div className="mt-2">
          <Field label="注記" hint="別途加算・確認事項など（見積書の文章）">
            <textarea
              value={terms}
              onChange={(e) => { setTerms(e.target.value); setSaved(false); }}
              rows={3}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-[13px] leading-snug text-slate-900 transition-all duration-150 ease-in-out focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </Field>
        </div>
      </Section>

      <Section title="単価の行" hint="1行＝1マス。下のプレビューで格子を確かめてください">
        <RateRowsTable rows={rows} onChange={(r) => { setSaved(false); setRows(r); }} />
      </Section>

      <Section title="プレビュー" hint="取引先の画面ではこう見えます">
        <RateCardGrid card={preview} />
      </Section>

      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
        {error && <span className="mr-auto text-[13px] text-rose-700">{error}</span>}
        {saved && !error && <span className="mr-auto text-[13px] text-emerald-700">保存しました。</span>}
        {canSync && (
          <label className="inline-flex items-center gap-1.5 text-[13px] text-slate-700">
            <input type="checkbox" checked={sync} onChange={(e) => setSync(e.target.checked)} />
            同じ数字のままの {sameCount} 社の単価も、過去の分まで一緒に直す
          </label>
        )}
        <button
          type="button"
          disabled={pending}
          onClick={save}
          className="h-9 rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white transition-all duration-150 ease-in-out hover:bg-indigo-700 disabled:opacity-50"
        >
          {pending ? "保存中…" : initial.id ? "保存する" : "作る"}
        </button>
      </div>
    </div>
  );
}
