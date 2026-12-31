// 取引先・現場の単価を画面で直接直す［編集］（2026-12-31 柴山）。事務・管理者にだけ出す。
//
// 🔴 改定も打ち間違いの直しもここ1つ。違いは「履歴」の選び方だけ（2026-12-31 柴山）：
//   残す → 選んだ稼働日から推移に1行増える ／ 残さない → 開いた行の数字を書き換える（日付は変わらない）。
// 🔴 直すのはその取引先・現場専用の写し。テンプレートもほかの取引先も変わらない。
"use client";

import { useState } from "react";
import { saveCustomerRate } from "@/app/masters/rates/actions";
import { callAction } from "@/lib/action-call";
import { formatBoardDate } from "@/lib/board-format";
import { cellLabel, knownStart, type RateCard } from "@/lib/rate-labels";
import { FIELD, Field, Notice } from "@/components/masters/FormBits";
import { RateCardGrid } from "@/components/masters/RateCardGrid";
import {
  RateRowsTable,
  fromItem,
  isBadAmount,
  toGridItems,
  toInputs,
  type RateRow,
} from "@/components/masters/RateRowsTable";

const BTN =
  "rounded-md border border-slate-300 bg-white px-2 py-1 text-[12px] font-medium text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100 disabled:opacity-50";

type Props = {
  /** どこの単価か（例：取引先全体／現場：○○） */
  place: string;
  /** 直す元になる推移の行と、その中身 */
  assignmentId: string;
  card: RateCard;
  /** その行の開始日とメモ */
  rowFrom: string;
  rowNote: string | null;
  today: string;
  /** 初めに「残す」を選んでおくか。今の単価の［編集］は残す、推移の行の［編集］は残さない */
  keepByDefault: boolean;
  /** 同じ取引先・現場の推移にある日付 */
  dates: string[];
};

export function RateEditButton({ small = false, ...props }: Props & { small?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          small
            ? "rounded border border-slate-300 px-1.5 py-0.5 text-[11px] font-medium text-slate-500 transition-all duration-150 ease-in-out hover:bg-slate-100 hover:text-slate-800"
            : "rounded-md bg-indigo-600 px-3 py-1 text-[12px] font-semibold text-white transition-all duration-150 ease-in-out hover:bg-indigo-700"
        }
      >
        編集
      </button>
      {/* 開くたびに作り直す＝前に打ちかけた数字を残さない */}
      {open && <RateEditDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function RateEditDialog({
  place,
  assignmentId,
  card,
  rowFrom,
  rowNote,
  today,
  keepByDefault,
  dates,
  onClose,
}: Props & { onClose: () => void }) {
  const [rows, setRows] = useState<RateRow[]>(() => card.items.map(fromItem));
  const [keep, setKeep] = useState(keepByDefault);
  // 今日から始まる行がもうあるときは空にして、日付を選んでもらう
  const [newFrom, setNewFrom] = useState(dates.includes(today) ? "" : today);
  // メモは行ごとのもの。書き換えるときに元のメモを消さないよう、別々に持つ
  const [newNote, setNewNote] = useState("");
  const [oldNote, setOldNote] = useState(rowNote ?? "");
  const [byRow, setByRow] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const from = keep ? newFrom : rowFrom;
  const note = keep ? newNote : oldNote;
  const taken = keep && dates.includes(newFrom);
  // 先の日付の行があると、直した単価はその前の日までしか効かない
  const next = [...dates].sort().find((d) => d > from);

  async function save() {
    const parsed = toInputs(rows);
    if ("message" in parsed) {
      setError(parsed.message);
      return;
    }
    setError(null);
    setPending(true);
    const r = await callAction(() =>
      saveCustomerRate({ assignmentId, keepHistory: keep, effectiveFrom: newFrom, note, items: parsed.items }),
    );
    setPending(false);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    onClose();
  }

  return (
    // 🔴 外側を押しても閉じない。打ちかけの数字が消えるため（閉じるのは［やめる］だけ）
    <div
      role="dialog"
      aria-modal="true"
      aria-label="単価の編集"
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/30 p-8 text-left"
    >
      <div className="flex w-[60rem] max-w-full flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-lg">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-[16px] font-semibold tracking-tight text-slate-900">単価の編集</h2>
          <span className="text-[13px] text-slate-600">
            {place}・{card.name}
          </span>
          <button type="button" className={`${BTN} ml-auto`} onClick={() => setByRow(!byRow)}>
            {byRow ? "金額の入力に戻る" : "行を足す・消す"}
          </button>
        </div>

        {byRow ? (
          <RateRowsTable rows={rows} onChange={setRows} />
        ) : (
          <RateCardGrid
            card={{ ...card, items: toGridItems(rows, card.id) }}
            renderAmount={(item) => {
              const row = rows.find((r) => String(r.key) === item.id)!;
              return (
                <input
                  inputMode="numeric"
                  aria-label={cellLabel(item)}
                  value={row.amount}
                  onChange={(e) => setRows(rows.map((r) => (r.key === row.key ? { ...r, amount: e.target.value } : r)))}
                  className={`h-8 w-20 rounded border bg-white px-1.5 text-right font-mono text-[13px] tabular-nums text-slate-900 transition-all duration-150 ease-in-out focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 ${
                    isBadAmount(row.amount) ? "border-rose-400" : "border-slate-300"
                  }`}
                />
              );
            }}
          />
        )}

        <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-slate-800">
          <legend className="mb-1 text-[12px] font-medium text-slate-500">変更の履歴</legend>
          {[
            { value: true, label: "残す（推移に1行増やす）" },
            { value: false, label: "残さない（この単価を書き換える）" },
          ].map((o) => (
            <label key={o.label} className="flex cursor-pointer items-center gap-1.5">
              <input
                type="radio"
                name="keep-history"
                checked={keep === o.value}
                onChange={() => setKeep(o.value)}
                className="accent-indigo-600"
              />
              {o.label}
            </label>
          ))}
        </fieldset>

        <div className={`grid gap-2 ${keep ? "grid-cols-[11rem_1fr]" : ""}`}>
          {keep && (
            <Field label="この稼働日の分から">
              <input type="date" required value={newFrom} onChange={(e) => setNewFrom(e.target.value)} className={FIELD} />
            </Field>
          )}
          <Field label="メモ" hint="例：26年3月請求書に新単価同封済み">
            <input value={note} onChange={(e) => (keep ? setNewNote : setOldNote)(e.target.value)} className={FIELD} />
          </Field>
        </div>

        {from && (
          <p className={`text-[13px] leading-snug ${taken || !keep ? "text-amber-700" : "text-slate-600"}`}>
            {taken
              ? `${formatBoardDate(from)} からの単価が推移にもうあります。別の日付にするか、推移のその行の［編集］で「残さない」を選んで直してください。`
              : keep
                ? `推移に1行増えます。${formatBoardDate(from)} より前の単価はそのまま残ります。`
                : `${knownStart(from) ? `${formatBoardDate(from)} からの` : "開始日不明の"}単価を、過去の分も含めて書き換えます。前の数字は残りません。`}
            {!taken && next && `${formatBoardDate(next)} からは、推移にある別の単価に変わります。`}
          </p>
        )}
        {error && <Notice kind="error">{error}</Notice>}

        <div className="flex justify-end gap-2">
          <button type="button" className={BTN} disabled={pending} onClick={onClose}>
            やめる
          </button>
          <button
            type="button"
            disabled={pending || !from || taken}
            onClick={save}
            className="h-9 rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white transition-all duration-150 ease-in-out hover:bg-indigo-700 disabled:opacity-50"
          >
            {pending ? "保存中…" : "保存する"}
          </button>
        </div>
      </div>
    </div>
  );
}
