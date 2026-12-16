// 単価表の編集フォーム（2026-12-16）。事務・管理者だけ。
//
// 🔴 中身は「1行＝1マス」で直す（職種・勤務帯・曜日・通常/残業・単位 → 金額）。
//   表の形が1つではない（16マス／24マス／平日・休日のみ／京急の誘導員A・B…）ので、
//   格子の入力欄に固定せず、DB と同じ「行」の形で入れてもらう。下に格子のプレビューを出して確かめてもらう。
//
// 🔴 使っている取引先がある表を直すときは、確認のチェックを入れないと保存できない。
//   表の数字を直すと、その全社の**過去の単価まで**変わる。改定は「新しい表を作って日付から付ける」。
"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { saveRateCard, type RateCardItemInput } from "@/app/masters/rates/actions";
import { callAction } from "@/lib/action-call";
import { FIELD, Field, Notice, Section } from "@/components/masters/FormBits";
import { RateCardGrid } from "@/components/masters/RateCardGrid";
import {
  RATE_DAY_KIND_LABEL,
  RATE_JOB_LABEL,
  RATE_SHIFT_LABEL,
  RATE_UNIT_LABEL,
  type RateCard,
  type RateCardItem,
  type RateDayKind,
  type RateJob,
  type RateShift,
  type RateUnit,
} from "@/lib/rate-labels";

/** 編集中の1行。金額は打ちかけを持てるよう文字で持つ */
type Row = {
  key: number;
  job: RateJob;
  label: string;
  shift: RateShift;
  day_kind: RateDayKind;
  is_overtime: boolean;
  unit: RateUnit;
  amount: string;
};

const CELL =
  "h-8 rounded border border-slate-300 bg-white px-1.5 text-[13px] text-slate-900 transition-all duration-150 ease-in-out focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20";
const BTN =
  "rounded-md border border-slate-300 bg-white px-2 py-1 text-[12px] font-medium text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100 disabled:opacity-50";

let nextKey = 1;
function fromItem(i: RateCardItem): Row {
  return {
    key: nextKey++,
    job: i.job,
    label: i.label ?? "",
    shift: i.shift,
    day_kind: i.day_kind,
    is_overtime: i.is_overtime,
    unit: i.unit,
    amount: String(i.amount),
  };
}
function blank(p: Partial<Row> = {}): Row {
  return {
    key: nextKey++,
    job: "traffic",
    label: "",
    shift: "day",
    day_kind: "weekday",
    is_overtime: false,
    unit: "person_day",
    amount: "",
    ...p,
  };
}

/** 標準の形（2職種 × 日勤・夜勤 × 平日・土曜・休日）の行を空の金額で並べる */
function standardRows(): Row[] {
  const rows: Row[] = [];
  for (const job of ["traffic", "train"] as RateJob[])
    for (const shift of ["day", "night"] as RateShift[])
      for (const day_kind of ["weekday", "saturday", "holiday"] as RateDayKind[]) rows.push(blank({ job, shift, day_kind }));
  return rows;
}

/** "23,500" や全角数字も受ける */
function parseAmount(s: string): number {
  const t = s.normalize("NFKC").replace(/[,\s円]/g, "");
  return /^\d+$/.test(t) ? Number(t) : NaN;
}

export function RateCardEditor({
  initial,
  customerCount,
}: {
  initial: {
    id: string | null;
    name: string;
    terms: string;
    status: "active" | "inactive";
    items: RateCardItem[];
  };
  customerCount: number;
}) {
  const router = useRouter();
  const [name, setName] = useState(initial.name);
  const [terms, setTerms] = useState(initial.terms);
  const [status, setStatus] = useState(initial.status);
  const [rows, setRows] = useState<Row[]>(() => initial.items.map(fromItem));
  const [ack, setAck] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const needsAck = initial.id !== null && customerCount > 0;

  const patch = (key: number, p: Partial<Row>) => {
    setSaved(false);
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
  };

  // プレビュー：金額が読める行だけで格子を組む
  const preview: RateCard = useMemo(
    () => ({
      id: initial.id ?? "new",
      name,
      terms: terms || null,
      status,
      items: rows
        .map((r, i) => ({ r, i, amount: parseAmount(r.amount) }))
        .filter(({ amount }) => !Number.isNaN(amount))
        .map(({ r, i, amount }) => ({
          id: String(r.key),
          rate_card_id: initial.id ?? "new",
          job: r.job,
          label: r.job === "other" ? r.label || "（名前なし）" : null,
          shift: r.shift,
          day_kind: r.day_kind,
          is_overtime: r.is_overtime,
          unit: r.unit,
          amount,
          sort: i,
        })),
    }),
    [rows, name, terms, status, initial.id],
  );

  async function save() {
    setError(null);
    const items: RateCardItemInput[] = [];
    for (const [n, r] of rows.entries()) {
      const amount = parseAmount(r.amount);
      if (Number.isNaN(amount)) {
        setError(`${n + 1}行目：金額を数字で入れてください（要らない行は［×］で消してください）。`);
        return;
      }
      items.push({ job: r.job, label: r.label, shift: r.shift, day_kind: r.day_kind, is_overtime: r.is_overtime, unit: r.unit, amount });
    }
    setPending(true);
    const res = await callAction(() => saveRateCard({ id: initial.id, name, terms, status, items }));
    setPending(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setSaved(true);
    setAck(false);
    if (initial.id === null) router.replace(`/masters/rates/cards/${res.id}`);
  }

  return (
    <div className="flex flex-col gap-3">
      {needsAck && (
        <Notice kind="error">
          この表は {customerCount} 社が使っています。数字を直すと、その全社の<strong>今までの単価も</strong>変わります。
          値上げ・改定のときは直さずに、一覧の［複製して作る］で新しい表を作り、取引先の画面の［単価を変える］で日付から付けてください。
        </Notice>
      )}

      <Section title="表の名前・注記">
        <div className="grid grid-cols-[1fr_10rem] gap-2">
          <Field label="表の名前" hint="例：標準 24（見積書）">
            <input value={name} onChange={(e) => { setName(e.target.value); setSaved(false); }} className={FIELD} />
          </Field>
          <Field label="状態">
            <select value={status} onChange={(e) => { setStatus(e.target.value as "active" | "inactive"); setSaved(false); }} className={FIELD}>
              <option value="active">使用中</option>
              <option value="inactive">使わない</option>
            </select>
          </Field>
        </div>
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
        <div className="overflow-x-auto rounded-md border border-slate-200">
          <table className="w-full border-collapse text-[13px]">
            <thead className="bg-slate-50 text-left text-[11px] font-semibold text-slate-500">
              <tr className="border-b border-slate-200">
                <th className="w-8 px-2 py-1.5 text-right">#</th>
                <th className="px-2 py-1.5">職種</th>
                <th className="px-2 py-1.5">勤務帯</th>
                <th className="px-2 py-1.5">曜日</th>
                <th className="px-2 py-1.5">残業</th>
                <th className="px-2 py-1.5">単位</th>
                <th className="px-2 py-1.5 text-right">金額（円）</th>
                <th className="w-8 px-2 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, n) => (
                <tr key={r.key} className="border-b border-slate-100 last:border-b-0 hover:bg-slate-50">
                  <td className="px-2 py-1 text-right text-[11px] text-slate-400">{n + 1}</td>
                  <td className="px-2 py-1">
                    <div className="flex gap-1">
                      <select value={r.job} onChange={(e) => patch(r.key, { job: e.target.value as RateJob })} className={CELL}>
                        {(Object.keys(RATE_JOB_LABEL) as RateJob[]).map((k) => (
                          <option key={k} value={k}>{RATE_JOB_LABEL[k]}</option>
                        ))}
                      </select>
                      {r.job === "other" && (
                        <input
                          value={r.label}
                          placeholder="名前（例：誘導員A）"
                          onChange={(e) => patch(r.key, { label: e.target.value })}
                          className={`${CELL} w-36`}
                        />
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-1">
                    <select value={r.shift} onChange={(e) => patch(r.key, { shift: e.target.value as RateShift })} className={CELL}>
                      {(Object.keys(RATE_SHIFT_LABEL) as RateShift[]).map((k) => (
                        <option key={k} value={k}>{RATE_SHIFT_LABEL[k]}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-1">
                    <select value={r.day_kind} onChange={(e) => patch(r.key, { day_kind: e.target.value as RateDayKind })} className={CELL}>
                      {(Object.keys(RATE_DAY_KIND_LABEL) as RateDayKind[]).map((k) => (
                        <option key={k} value={k}>{RATE_DAY_KIND_LABEL[k]}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-1">
                    <label className="inline-flex items-center gap-1 text-[12px] text-slate-600">
                      <input type="checkbox" checked={r.is_overtime} onChange={(e) => patch(r.key, { is_overtime: e.target.checked })} />
                      残業
                    </label>
                  </td>
                  <td className="px-2 py-1">
                    <select value={r.unit} onChange={(e) => patch(r.key, { unit: e.target.value as RateUnit })} className={CELL}>
                      {(Object.keys(RATE_UNIT_LABEL) as RateUnit[]).map((k) => (
                        <option key={k} value={k}>{RATE_UNIT_LABEL[k]}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-1 text-right">
                    <input
                      inputMode="numeric"
                      value={r.amount}
                      onChange={(e) => patch(r.key, { amount: e.target.value })}
                      className={`${CELL} w-28 text-right font-mono tabular-nums ${
                        r.amount !== "" && Number.isNaN(parseAmount(r.amount)) ? "border-rose-400" : ""
                      }`}
                    />
                  </td>
                  <td className="px-2 py-1 text-center">
                    <button
                      type="button"
                      title="この行を消す"
                      onClick={() => { setSaved(false); setRows((rs) => rs.filter((x) => x.key !== r.key)); }}
                      className="rounded px-1.5 text-slate-400 transition-all duration-150 ease-in-out hover:bg-rose-50 hover:text-rose-600"
                    >
                      ×
                    </button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-4 text-center text-[13px] text-slate-500">
                    行がありません。下の［標準の形で行を入れる］か［行を足す］で始めてください。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={BTN} onClick={() => { setSaved(false); setRows((rs) => [...rs, blank()]); }}>
            行を足す
          </button>
          <button
            type="button"
            className={BTN}
            onClick={() => { setSaved(false); setRows((rs) => [...rs, ...standardRows()]); }}
          >
            標準の形で行を入れる（交通誘導・列車見張 × 日勤・夜勤 × 平日・土曜・休日）
          </button>
        </div>
      </Section>

      <Section title="プレビュー" hint="取引先の画面ではこう見えます">
        <RateCardGrid card={preview} />
      </Section>

      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
        {error && <span className="mr-auto text-[13px] text-rose-700">{error}</span>}
        {saved && !error && <span className="mr-auto text-[13px] text-emerald-700">保存しました。</span>}
        {needsAck && (
          <label className="inline-flex items-center gap-1.5 text-[13px] text-slate-700">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            写し間違いを直すので、{customerCount} 社の過去の単価も変わってよい
          </label>
        )}
        <button
          type="button"
          disabled={pending || (needsAck && !ack)}
          onClick={save}
          className="h-9 rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white transition-all duration-150 ease-in-out hover:bg-indigo-700 disabled:opacity-50"
        >
          {pending ? "保存中…" : initial.id ? "保存する" : "作る"}
        </button>
      </div>
    </div>
  );
}
