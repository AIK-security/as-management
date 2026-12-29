// 取引先単価の書き込み（2026-12-16）。事務・管理者だけ。
//
// 🔴 認可は3枚重ね。ここは2枚目の関門（requirePermission("rates_edit")）。
//   最後の砦は RLS（単価の表は can_edit_rates()＝事務・管理者で閉じている・20261210000000_unit_prices.sql）。
//
// 🔴 改定は「表を直す」のではなく「新しい表を、日付から付ける」（設計 §2-3・回答③）。
//   表の数字を直すと、その表を使う取引先すべての**過去の単価まで**変わってしまう。
//   表を直すのは写し間違いのときだけ。画面でもそう案内する。
"use server";

import { refresh } from "next/cache";
import { requirePermission } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayInJst } from "@/lib/board-format";
import { fetchAll } from "@/lib/fetch-all";
import { activeCardUsers, type RateUsageRow } from "@/lib/rate-usage";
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
  await requirePermission("rates_edit");
  if (!input.cardId) return { ok: false, message: "単価表を選んでください。" };
  if (!DATE.test(input.effectiveFrom)) return { ok: false, message: "稼働日を入れてください。" };

  const supabase = await createClient();
  // 開いたままの画面には、あとからアーカイブされた表が選択肢に残っている
  const { data: card, error: cardError } = await supabase
    .from("rate_cards")
    .select("status")
    .eq("id", input.cardId)
    .maybeSingle();
  if (cardError) return { ok: false, message: `付けられませんでした（${cardError.message}）` };
  if (card?.status === "inactive") {
    return { ok: false, message: "この単価表はアーカイブされています。「単価表の一覧」で戻してから付けてください。" };
  }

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
  await requirePermission("rates_edit");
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
  await requirePermission("rates_edit");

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

/**
 * 単価表をアーカイブする／戻す（2026-12-29）。rate_cards.status の inactive ＝アーカイブ済み。
 * 🔴 使用中の取引先（今日効いている・これから始まる）がある表はアーカイブさせない。
 *   アーカイブしても割り当ては残るので、過去の単価の推移と金額は変わらない。
 */
export async function setRateCardArchived(input: { id: string; archived: boolean }): Promise<RateActionResult> {
  await requirePermission("rates_edit");
  const supabase = await createClient();

  if (input.archived) {
    // 今日効いているかは同じ取引先の別の表との前後で決まるので、全件を読む
    const res = await fetchAll<RateUsageRow>((from, to) =>
      supabase
        .from("rate_assignments")
        .select("rate_card_id, customer_id, site_id, effective_from")
        .order("id")
        .range(from, to),
    );
    if (res.error) return { ok: false, message: `アーカイブできませんでした（${res.error.message}）` };
    const count = activeCardUsers(res.data, todayInJst()).get(input.id)?.size ?? 0;
    if (count > 0) return { ok: false, message: `${count} 社が使用中のためアーカイブできません。` };
  }

  const what = input.archived ? "アーカイブできませんでした" : "戻せませんでした";
  const { error, count } = await supabase
    .from("rate_cards")
    .update({ status: input.archived ? "inactive" : "active" }, { count: "exact" })
    .eq("id", input.id);
  if (error) return { ok: false, message: `${what}（${error.message}）` };
  if (!count) return { ok: false, message: `${what}（権限が無いか、表が見つかりません）。` };

  refresh();
  return { ok: true };
}

// ── 別途加算料金・担当者（2026-12-16）─────────────────────────
//   どちらも単価と同じ表の仲間で、RLS は can_edit_rates()（事務・管理者）。
//   取引先全体か現場ごと（site_id）。現場は sites (id, customer_id) を指す外部キーで、その取引先の現場に限られる。

function siteError(error: { code?: string; message: string }, what: string): string {
  if (error.code === "23503") return "その現場はこの取引先のものではありません。";
  if (error.code === "23514") return "金額か備考のどちらかを入れてください（実費などは備考に書きます）。";
  if (error.code === "42501") return "単価を書き換える権限がありません。";
  return `${what}できませんでした（${error.message}）`;
}

/** 別途加算料金を足す・直す（id があれば直す） */
export async function saveExtraCharge(input: {
  id: string | null;
  customerId: string;
  siteId: string | null;
  name: string;
  unit: string;
  /** 空なら金額なし（実費など）。そのときは備考が要る */
  amount: string;
  note: string;
}): Promise<RateActionResult> {
  await requirePermission("rates_edit");
  const name = input.name.trim();
  if (!name) return { ok: false, message: "名前を入れてください（例：緊急対応）。" };
  const a = input.amount.normalize("NFKC").replace(/[,\s円]/g, "");
  if (a !== "" && !/^\d+$/.test(a)) return { ok: false, message: "金額は数字で入れてください。" };
  const amount = a === "" ? null : Number(a);
  const note = input.note.trim() || null;
  if (amount === null && !note) {
    return { ok: false, message: "金額か備考のどちらかを入れてください（実費などは備考に書きます）。" };
  }

  const row = {
    customer_id: input.customerId,
    site_id: input.siteId || null,
    name,
    unit: input.unit.trim() || null,
    amount,
    note,
  };
  const supabase = await createClient();
  const { error } = input.id
    ? await supabase.from("extra_charges").update(row).eq("id", input.id)
    : await supabase.from("extra_charges").insert(row);
  if (error) return { ok: false, message: siteError(error, "保存") };

  refresh();
  return { ok: true };
}

export async function deleteExtraCharge(input: { id: string }): Promise<RateActionResult> {
  await requirePermission("rates_edit");
  const supabase = await createClient();
  const { error, count } = await supabase.from("extra_charges").delete({ count: "exact" }).eq("id", input.id);
  if (error) return { ok: false, message: siteError(error, "消") };
  if (!count) return { ok: false, message: "消せませんでした（権限が無いか、もう消されています）。" };
  refresh();
  return { ok: true };
}

/** 担当者を足す・直す（id があれば直す）。🔴 個人情報。見られる範囲は単価と同じ */
export async function saveContact(input: {
  id: string | null;
  customerId: string;
  siteId: string | null;
  name: string;
  department: string;
  tel: string;
  fax: string;
  mobile: string;
  email: string;
  note: string;
}): Promise<RateActionResult> {
  await requirePermission("rates_edit");
  const name = input.name.trim();
  if (!name) return { ok: false, message: "氏名を入れてください。" };
  const t = (s: string) => s.trim() || null;
  const email = t(input.email);
  if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) return { ok: false, message: "E-mail の形が正しくありません。" };

  const row = {
    customer_id: input.customerId,
    site_id: input.siteId || null,
    name,
    department: t(input.department),
    tel: t(input.tel),
    fax: t(input.fax),
    mobile: t(input.mobile),
    email,
    note: t(input.note),
  };
  const supabase = await createClient();
  const { error } = input.id
    ? await supabase.from("customer_contacts").update(row).eq("id", input.id)
    : await supabase.from("customer_contacts").insert(row);
  if (error) return { ok: false, message: siteError(error, "保存") };

  refresh();
  return { ok: true };
}

export async function deleteContact(input: { id: string }): Promise<RateActionResult> {
  await requirePermission("rates_edit");
  const supabase = await createClient();
  const { error, count } = await supabase.from("customer_contacts").delete({ count: "exact" }).eq("id", input.id);
  // 請求先がこの担当者を指している（2026-12-24）
  if (error?.code === "23503") {
    return { ok: false, message: "請求先の担当者になっているため消せません。先に「請求先」で別の担当者に変えてください。" };
  }
  if (error) return { ok: false, message: siteError(error, "消") };
  if (!count) return { ok: false, message: "消せませんでした（権限が無いか、もう消されています）。" };
  refresh();
  return { ok: true };
}

/**
 * 請求情報を直す（2026-12-16）。
 * 🔴 customers の RLS は事務に開いていない。DB 関数 update_customer_billing が7列だけを書き、
 *   関数の中で can_edit_rates()（事務・管理者）を確かめる（20261216180000_update_customer_billing.sql）。
 */
export async function saveCustomerBilling(input: {
  customerId: string;
  invoiceRegistrationNo: string;
  billToAddress: string;
  /** "" ＝未設定・"31" ＝末日 */
  closingDay: string;
  invoiceDueNote: string;
  paymentNote: string;
  usesDesignatedInvoice: boolean;
  billingNote: string;
}): Promise<RateActionResult> {
  await requirePermission("rates_edit");
  let closing: number | null = null;
  if (input.closingDay !== "") {
    closing = Number(input.closingDay);
    if (!Number.isInteger(closing) || closing < 1 || closing > 31) {
      return { ok: false, message: "締日は1〜31（31＝末日）で選んでください。" };
    }
  }
  const reg = input.invoiceRegistrationNo.normalize("NFKC").replace(/\s/g, "");
  if (reg && !/^T\d{13}$/.test(reg)) {
    return { ok: false, message: "登録番号は「T」と数字13桁で入れてください（例：T1234567890123）。" };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_customer_billing", {
    p_customer_id: input.customerId,
    p_invoice_registration_no: reg,
    p_bill_to_address: input.billToAddress,
    p_closing_day: closing,
    p_invoice_due_note: input.invoiceDueNote,
    p_payment_note: input.paymentNote,
    p_uses_designated_invoice: input.usesDesignatedInvoice,
    p_billing_note: input.billingNote,
  });
  if (error) {
    if (error.code === "42501") return { ok: false, message: "請求情報を書き換える権限がありません。" };
    if (error.code === "P0002") return { ok: false, message: "取引先が見つかりません。" };
    return { ok: false, message: `保存できませんでした（${error.message}）` };
  }
  refresh();
  return { ok: true };
}

/**
 * 「単価不要」の印を付ける／外す（2026-12-18）。
 * 🔴 印の付いた取引先は［単価なし］に出ない。新しい案件が入っても［解除］まで出し直さない（柴山）
 */
export async function setRateExemption(input: {
  customerId: string;
  exempt: boolean;
  note: string;
}): Promise<RateActionResult> {
  await requirePermission("rates_edit");
  const supabase = await createClient();
  if (input.exempt) {
    const { error } = await supabase
      .from("rate_exemptions")
      .upsert({ customer_id: input.customerId, note: input.note.trim() || null });
    if (error) {
      if (error.code === "42501") return { ok: false, message: "単価を書き換える権限がありません。" };
      return { ok: false, message: `印を付けられませんでした（${error.message}）` };
    }
  } else {
    const { error } = await supabase.from("rate_exemptions").delete().eq("customer_id", input.customerId);
    if (error) return { ok: false, message: `戻せませんでした（${error.message}）` };
  }
  refresh();
  return { ok: true };
}
