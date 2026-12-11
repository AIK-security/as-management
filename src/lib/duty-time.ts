// 内勤・管制・研修の時刻（2026-12-11）
//
// 🔴 なぜ要るか：べんり君では内勤・管制を「102 内勤」の1行で入れ、時刻を毎回書いている。
//   給与計算で使っている（確認担当・12/10）ため、18列CSV に時刻が要る。
//   研修（2026-11-10）と同じ duty_start_* の列を使う（20261211000000_office_control_times.sql）。
//
// 🔴 このファイルは画面とサーバの両方から読む。"use server" にしない
//   （"use server" のファイルから出した関数は、すべて外から呼べる URL になる）。
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OffKind } from "@/lib/types";

/** 時刻を持つ業務外のうち、時刻だけを持つもの（研修は現場も持つので別に扱う） */
export const TIMED_OFF_KINDS: readonly OffKind[] = ["office", "control"];

export type DutyTime = {
  startH: number;
  startM: number;
  endH: number;
  endM: number;
  breakMin: number;
};

/**
 * よく使う時刻（9月のべんり君の内勤で多かったもの）。ボタンで1回で選べるようにする。
 * 🔴 これ以外（9:15-16:00 休憩45 など）は手で入れる
 */
export const DUTY_TIME_PRESETS: readonly DutyTime[] = [
  { startH: 8, startM: 0, endH: 17, endM: 0, breakMin: 60 },
  { startH: 9, startM: 0, endH: 18, endM: 0, breakMin: 60 },
  { startH: 10, startM: 0, endH: 19, endM: 0, breakMin: 60 },
  { startH: 13, startM: 0, endH: 22, endM: 0, breakMin: 60 },
];

/** 名札に添える短い書き方。分が 0 なら省く（A表の書き方「9-18」） */
export function shortDutyTime(t: DutyTime): string {
  const hm = (h: number, m: number) => (m === 0 ? String(h) : `${h}:${String(m).padStart(2, "0")}`);
  return `${hm(t.startH, t.startM)}-${hm(t.endH, t.endM)}`;
}

export function sameDutyTime(a: DutyTime, b: DutyTime): boolean {
  return (
    a.startH === b.startH &&
    a.startM === b.startM &&
    a.endH === b.endH &&
    a.endM === b.endM &&
    a.breakMin === b.breakMin
  );
}

/** 入力の検査。🔴 24時以降も入れられる（上限 29:59・「現場を追加」と同じ） */
export function validateDutyTime(t: DutyTime): string | null {
  const ok =
    Number.isInteger(t.startH) && t.startH >= 0 && t.startH <= 29 &&
    Number.isInteger(t.startM) && t.startM >= 0 && t.startM <= 59 &&
    Number.isInteger(t.endH) && t.endH >= 0 && t.endH <= 29 &&
    Number.isInteger(t.endM) && t.endM >= 0 && t.endM <= 59 &&
    Number.isInteger(t.breakMin) && t.breakMin >= 0;
  return ok ? null : "時刻を見直してください。";
}

export function dutyTimeColumns(t: DutyTime) {
  return {
    duty_start_h: t.startH,
    duty_start_m: t.startM,
    duty_end_h: t.endH,
    duty_end_m: t.endM,
    duty_break_min: t.breakMin,
  };
}

type DutyTimeRow = {
  duty_start_h: number | null;
  duty_start_m: number | null;
  duty_end_h: number | null;
  duty_end_m: number | null;
  duty_break_min: number | null;
};

/** DB の行から時刻を取り出す。未入力は null */
export function dutyTimeOf(a: DutyTimeRow): DutyTime | null {
  if (a.duty_start_h === null || a.duty_end_h === null) return null;
  return {
    startH: a.duty_start_h,
    startM: a.duty_start_m ?? 0,
    endH: a.duty_end_h,
    endM: a.duty_end_m ?? 0,
    breakMin: a.duty_break_min ?? 0,
  };
}

/**
 * その人の**前回の**内勤・管制の時刻（入れるときの既定値）。
 * 🔴 同じ人は同じ時刻のことが多い ── 毎回入れさせない（2026-12-11・柴山）。
 *   既定値は名札に「9-18」と出るので、違えば押して直す（黙って違う時刻で出ない）。
 *   前回が無ければ null（名札に「時刻？」が出て、18列は止まる）
 */
export async function lastDutyTime(
  supabase: SupabaseClient,
  input: { guardId: string; offKind: OffKind; beforeDate: string },
): Promise<DutyTime | null> {
  const { data, error } = await supabase
    .from("assignments")
    .select("duty_start_h, duty_start_m, duty_end_h, duty_end_m, duty_break_min")
    .eq("guard_id", input.guardId)
    .eq("kind", "off")
    .eq("off_kind", input.offKind)
    .lt("work_date", input.beforeDate)
    .not("duty_start_h", "is", null)
    .order("work_date", { ascending: false })
    .limit(1);
  // 🔴 既定値が取れないだけなら入れる操作は止めない（未入力として扱われ、名札と18列で気づける）
  if (error || !data || data.length === 0) return null;
  return dutyTimeOf(data[0] as DutyTimeRow);
}
