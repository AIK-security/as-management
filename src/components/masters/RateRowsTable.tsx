// 単価の行を足す・消す・直す表（2026-12-31 に RateCardEditor から切り出し）。
// テンプレートの編集と、取引先の画面の［編集］で同じものを使う。
//
// 🔴 「1行＝1マス」（職種・勤務帯・曜日・通常/残業・単位 → 金額）。
//   表の形が1つではない（16マス／24マス／平日・休日のみ／京急の誘導員A・B…）ので、DB と同じ「行」の形で入れてもらう。
"use client";

import type { RateCardItemInput } from "@/app/masters/rates/actions";
import {
  RATE_DAY_KIND_LABEL,
  RATE_JOB_LABEL,
  RATE_SHIFT_LABEL,
  RATE_UNIT_LABEL,
  type RateCardItem,
  type RateDayKind,
  type RateJob,
  type RateShift,
  type RateUnit,
} from "@/lib/rate-labels";

/** 編集中の1行。金額は打ちかけを持てるよう文字で持つ */
export type RateRow = {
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
export function fromItem(i: RateCardItem): RateRow {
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
function blank(p: Partial<RateRow> = {}): RateRow {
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
function standardRows(): RateRow[] {
  const rows: RateRow[] = [];
  for (const job of ["traffic", "train"] as RateJob[])
    for (const shift of ["day", "night"] as RateShift[])
      for (const day_kind of ["weekday", "saturday", "holiday"] as RateDayKind[]) rows.push(blank({ job, shift, day_kind }));
  return rows;
}

/** "23,500" や全角数字も受ける */
export function parseAmount(s: string): number {
  const t = s.normalize("NFKC").replace(/[,\s円]/g, "");
  return /^\d+$/.test(t) ? Number(t) : NaN;
}

/** 打ちかけの金額が読めないか（空は「まだ入れていない」ので赤くしない） */
export function isBadAmount(s: string): boolean {
  return s !== "" && Number.isNaN(parseAmount(s));
}

/** 格子（RateCardGrid）に渡す形。id は行の key。金額が読めない行は 0 で並べ、位置だけ保つ */
export function toGridItems(rows: RateRow[], cardId: string): RateCardItem[] {
  return rows.map((r, i) => {
    const amount = parseAmount(r.amount);
    return {
      id: String(r.key),
      rate_card_id: cardId,
      job: r.job,
      label: r.job === "other" ? r.label || "（名前なし）" : null,
      shift: r.shift,
      day_kind: r.day_kind,
      is_overtime: r.is_overtime,
      unit: r.unit,
      amount: Number.isNaN(amount) ? 0 : amount,
      sort: i,
    };
  });
}

/** 保存に渡す形。金額が読めない行があれば、その行を知らせる文を返す */
export function toInputs(rows: RateRow[]): { items: RateCardItemInput[] } | { message: string } {
  const items: RateCardItemInput[] = [];
  for (const [n, r] of rows.entries()) {
    const amount = parseAmount(r.amount);
    if (Number.isNaN(amount)) {
      return { message: `${n + 1}行目：金額を数字で入れてください（要らない行は［×］で消してください）。` };
    }
    items.push({ job: r.job, label: r.label, shift: r.shift, day_kind: r.day_kind, is_overtime: r.is_overtime, unit: r.unit, amount });
  }
  return { items };
}

export function RateRowsTable({ rows, onChange }: { rows: RateRow[]; onChange: (rows: RateRow[]) => void }) {
  const patch = (key: number, p: Partial<RateRow>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));

  return (
    <>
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
                      onClick={() => onChange(rows.filter((x) => x.key !== r.key))}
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
          <button type="button" className={BTN} onClick={() => onChange([...rows, blank()])}>
            行を足す
          </button>
          <button
            type="button"
            className={BTN}
            onClick={() => onChange([...rows, ...standardRows()])}
          >
            標準の形で行を入れる（交通誘導・列車見張 × 日勤・夜勤 × 平日・土曜・休日）
          </button>
        </div>
    </>
  );
}
