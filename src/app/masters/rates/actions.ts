// 取引先単価の書き込み（2026-12-16）。事務・管理者だけ。
//
// 🔴 認可は3枚重ね。ここは2枚目の関門（requireRole("office", "admin")）。
//   最後の砦は RLS（単価の表は can_edit_rates()＝事務・管理者で閉じている・20261210000000_unit_prices.sql）。
//
// 🔴 改定は「表を直す」のではなく「新しい表を、日付から付ける」（設計 §2-3・回答③）。
//   表の数字を直すと、その表を使う取引先すべての**過去の単価まで**変わってしまう。
//   表を直すのは写し間違いのときだけ。画面でもそう案内する。
"use server";

import { refresh } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { RateDayKind, RateJob, RateShift, RateUnit } from "@/lib/rate-labels";

export type RateActionResult = { ok: true } | { ok: false; message: string };
export type SaveCardResult = { ok: true; id: string } | { ok: false; message: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 単価表を取引先（または現場）に付ける。＝推移に1行増える */
export async function addRateAssignment(input: {
  customerId: string;
  /** 空＝取引先全体 */
  siteId: string | null;
  cardId: string;
  effectiveFrom: string;
  note: string;
}): Promise<RateActionResult> {
  await requireRole("office", "admin");
  if (!input.cardId) return { ok: false, message: "単価表を選んでください。" };
  if (!DATE.test(input.effectiveFrom)) return { ok: false, message: "稼働日を入れてください。" };

  const supabase = await createClient();
  const { error } = await supabase.from("rate_assignments").insert({
    customer_id: input.customerId,
    site_id: input.siteId || null,
    rate_card_id: input.cardId,
    effective_from: input.effectiveFrom,
    note: input.note.trim() || null,
  });
  if (error) {
    if (error.code === "23505") {
      return {
        ok: false,
        message: "同じ日から始まる単価がもうあります。間違って付けたものなら、推移の［外す］で外してから付け直してください。",
      };
    }
    // 23503 = 現場がその取引先のものではない（sites (id, customer_id) を指す外部キー）
    if (error.code === "23503") return { ok: false, message: "その現場はこの取引先のものではありません。" };
    if (error.code === "42501") return { ok: false, message: "単価を書き換える権限がありません。" };
    return { ok: false, message: `付けられませんでした（${error.message}）` };
  }

  refresh();
  return { ok: true };
}

/**
 * 推移の1行を外す。
 * 🔴 間違って付けたものを直すための操作。改定で古い単価を「終わらせる」ためのものではない
 *   （新しい行を足せば、その日から新しい方が効く）。
 */
export async function deleteRateAssignment(input: { id: string }): Promise<RateActionResult> {
  await requireRole("office", "admin");
  const supabase = await createClient();
  const { error, count } = await supabase
    .from("rate_assignments")
    .delete({ count: "exact" })
    .eq("id", input.id);
  if (error) return { ok: false, message: `外せませんでした（${error.message}）` };
  if (!count) return { ok: false, message: "外せませんでした（権限が無いか、もう外されています）。" };

  refresh();
  return { ok: true };
}

export type RateCardItemInput = {
  job: RateJob;
  label: string;
  shift: RateShift;
  day_kind: RateDayKind;
  is_overtime: boolean;
  unit: RateUnit;
  amount: number;
};

const JOBS: readonly string[] = ["traffic", "train", "other"];
const SHIFTS: readonly string[] = ["day", "night"];
const DAY_KINDS: readonly string[] = ["weekday", "saturday", "holiday", "weekday_saturday", "all"];
const UNITS: readonly string[] = ["person_day", "hour"];

/** 単価表を保存する（新規も同じ）。中身の行は丸ごと入れ替える */
export async function saveRateCard(input: {
  id: string | null;
  name: string;
  terms: string;
  status: "active" | "inactive";
  items: RateCardItemInput[];
}): Promise<SaveCardResult> {
  await requireRole("office", "admin");

  const name = input.name.trim();
  if (!name) return { ok: false, message: "表の名前を入れてください。" };
  if (input.items.length === 0) return { ok: false, message: "単価の行を1つ以上入れてください。" };

  const seen = new Set<string>();
  for (const [n, it] of input.items.entries()) {
    const row = `${n + 1}行目`;
    if (!JOBS.includes(it.job) || !SHIFTS.includes(it.shift) || !DAY_KINDS.includes(it.day_kind) || !UNITS.includes(it.unit)) {
      return { ok: false, message: `${row}：選び方が正しくありません。` };
    }
    if (it.job === "other" && !it.label.trim()) return { ok: false, message: `${row}：「その他」の名前を入れてください。` };
    if (!Number.isInteger(it.amount) || it.amount < 0) {
      return { ok: false, message: `${row}：金額は0以上の整数で入れてください。` };
    }
    const key = [it.job, it.job === "other" ? it.label.trim() : "", it.shift, it.day_kind, it.is_overtime, it.unit].join("|");
    if (seen.has(key)) return { ok: false, message: `${row}：同じ条件の行がほかにもあります。` };
    seen.add(key);
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_rate_card", {
    p_id: input.id,
    p_name: name,
    p_terms: input.terms.trim() || null,
    p_status: input.status,
    p_items: input.items.map((it, i) => ({
      job: it.job,
      label: it.job === "other" ? it.label.trim() : null,
      shift: it.shift,
      day_kind: it.day_kind,
      is_overtime: it.is_overtime,
      unit: it.unit,
      amount: it.amount,
      sort: i,
    })),
  });
  if (error) {
    if (error.code === "23505" && error.message.includes("rate_cards_name_key")) {
      return { ok: false, message: "同じ名前の単価表がもうあります。名前を変えてください。" };
    }
    if (error.code === "42501") return { ok: false, message: "単価を書き換える権限がありません。" };
    return { ok: false, message: `保存できませんでした（${error.message}）` };
  }

  refresh();
  return { ok: true, id: data as string };
}
