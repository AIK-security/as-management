// 内勤・管制の時刻を直すダイアログ（2026-12-11）
//
// 🔴 なぜ要るか：べんり君では内勤・管制を「102 内勤」の1行で入れ、時刻を毎回書いている。
//   給与計算で使っている（確認担当・12/10）ので、18列CSV に時刻が要る。
//
// 🔴 速さが仕様：
//   1. 入れたときに前回の時刻が既定で入る（サーバの lastDutyTime）。同じならここは開かない
//   2. よく使う時刻はボタン1回で保存する（8-17 / 9-18 / 10-19 / 13-22・休憩60分）
//   3. それ以外（9:15-16:00 休憩45分 など）は手で入れて保存
//
// 🔴 window.confirm / prompt は使わない（2026-09-04 決定）。
"use client";

import { useState } from "react";
import { TwoDigitInput } from "@/components/TwoDigitInput";
import { callAction } from "@/lib/action-call";
import { formatWeekDay } from "@/lib/board-format";
import {
  DUTY_TIME_PRESETS,
  sameDutyTime,
  shortDutyTime,
  type DutyTime,
} from "@/lib/duty-time";

type Result = { ok: true } | { ok: false; message: string };

const BTN =
  "rounded-md border-2 px-3 py-1.5 text-[14px] font-semibold transition-all duration-150 ease-in-out";
const FIELD =
  "h-9 rounded-md border border-slate-300 px-2 text-[14px] text-slate-900 transition-all duration-150 ease-in-out focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20";

export type DutyTimeDialogTarget = {
  /** 「内勤」「管制」 */
  kindLabel: string;
  guardName: string;
  workDate: string;
  /** 今入っている時刻。未入力は null */
  initial: DutyTime | null;
  save: (t: DutyTime) => Promise<Result>;
};

export function DutyTimeDialog({
  target,
  onClose,
}: {
  target: DutyTimeDialogTarget;
  onClose: () => void;
}) {
  const init = target.initial ?? DUTY_TIME_PRESETS[1];
  const [startH, setStartH] = useState(init.startH);
  const [startM, setStartM] = useState(init.startM);
  const [endH, setEndH] = useState(init.endH);
  const [endM, setEndM] = useState(init.endM);
  const [breakMin, setBreakMin] = useState(init.breakMin);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(t: DutyTime) {
    setPending(true);
    setError(null);
    const r = await callAction(() => target.save(t));
    setPending(false);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/20 pt-24"
      onPointerDown={(e) => {
        // 外側を押したら閉じる（中身を押したときは閉じない）
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label={`${target.kindLabel}の時刻`}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !e.nativeEvent.isComposing) onClose();
        }}
        className="w-[380px] rounded-lg border border-slate-200 bg-white p-3 text-left shadow-lg"
      >
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[14px] font-semibold tracking-tight text-slate-900">
            {target.kindLabel}：{target.guardName}
            <span className="ml-2 text-[12px] font-medium text-slate-500">
              {formatWeekDay(target.workDate)}
            </span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-medium text-slate-500 transition-all duration-150 ease-in-out hover:text-slate-800"
          >
            閉じる（Esc）
          </button>
        </div>

        <span className="text-[11px] font-medium text-slate-500">よく使う時刻（押すと保存・休憩60分）</span>
        <div className="mt-0.5 flex flex-wrap gap-1.5">
          {DUTY_TIME_PRESETS.map((p) => {
            const current = target.initial !== null && sameDutyTime(p, target.initial);
            return (
              <button
                key={shortDutyTime(p)}
                type="button"
                disabled={pending}
                onClick={() => void save(p)}
                className={[
                  "rounded-md border px-2.5 py-1 font-mono text-[14px] tabular-nums transition-all duration-150 ease-in-out",
                  current
                    ? "border-indigo-500 bg-indigo-50 text-indigo-700"
                    : "border-slate-300 bg-white text-slate-800 hover:bg-slate-100",
                ].join(" ")}
              >
                {shortDutyTime(p)}
              </button>
            );
          })}
        </div>

        {/* 🔴 24時以降も入れられる（「現場を追加」と同じ。上限 29:59） */}
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-0.5">
            <span className="text-[11px] font-medium text-slate-500">開始</span>
            <div className="flex items-center gap-1">
              <TwoDigitInput value={startH} onChange={setStartH} max={29} />
              <span className="text-slate-400">:</span>
              <TwoDigitInput value={startM} onChange={setStartM} max={59} />
            </div>
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[11px] font-medium text-slate-500">終了</span>
            <div className="flex items-center gap-1">
              <TwoDigitInput value={endH} onChange={setEndH} max={29} />
              <span className="text-slate-400">:</span>
              <TwoDigitInput value={endM} onChange={setEndM} max={59} />
            </div>
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[11px] font-medium text-slate-500">休憩（分）</span>
            <input
              type="number"
              min={0}
              step={5}
              value={breakMin}
              onChange={(e) => setBreakMin(Number(e.target.value))}
              className={FIELD + " w-16 text-right font-mono"}
            />
          </label>
        </div>

        {error && (
          <p className="mt-2 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[13px] text-rose-700">
            {error}
          </p>
        )}

        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => void save({ startH, startM, endH, endM, breakMin })}
            className={[
              BTN,
              pending
                ? "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400"
                : "cursor-pointer border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700",
            ].join(" ")}
          >
            {pending ? "保存中…" : "この時刻で保存"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className={BTN + " cursor-pointer border-slate-300 bg-white text-slate-700 hover:bg-slate-100"}
          >
            やめる
          </button>
        </div>
      </div>
    </div>
  );
}

/** 時刻が未入力の名札の色（2026-12-11・柴山「名札を赤くして未入力と分かるように」） */
export const DUTY_TIME_MISSING_PLATE = "border-rose-400 bg-rose-50 text-rose-700";

/**
 * 名札に添える時刻（配置ボードの内勤の箱・週表の管制）。
 * 🔴 未入力は「時刻」を赤で出し、名札も赤くする（DUTY_TIME_MISSING_PLATE）。
 *   18列（べんり君への引き渡し）が止まるため、入れ忘れに気づけるように
 */
export function DutyTimeNote({ time }: { time: DutyTime | null }) {
  if (!time) {
    return <span className="ml-1 text-[11px] font-semibold text-rose-600">時刻</span>;
  }
  return (
    <span className="ml-1 font-mono text-[11px] font-medium tabular-nums text-slate-500">
      {shortDutyTime(time)}
    </span>
  );
}
