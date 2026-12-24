// 請求先・工事件名の書き込み（2026-12-24）。［請求先・工事件名を編集］の権限がある人だけ。
//
// 🔴 認可は3枚重ね。ここは2枚目の関門（requirePermission("billing_edit")）。
//   最後の砦は RLS（20261224000000_billing_hierarchy.sql）。
"use server";

import { refresh } from "next/cache";
import { requirePermission } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export type BillingActionResult = { ok: true } | { ok: false; message: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const text = (s: string) => s.trim() || null;

function toMessage(error: { code?: string; message: string }): string {
  if (error.code === "42501") return "請求先・工事件名を書き換える権限がありません。";
  return `保存できませんでした（${error.message}）`;
}

export type DestinationInput = {
  /** 空なら新しく作る */
  id: string | null;
  customerId: string;
  officeName: string;
  contactId: string;
  address: string;
  /** "" ＝取引先と同じ・"31" ＝末日 */
  closingDay: string;
  invoiceDueNote: string;
  paymentNote: string;
  /** "" ＝取引先と同じ */
  designatedInvoice: "" | "yes" | "no";
  deliveryNote: string;
  note: string;
  active: boolean;
};

export async function saveDestination(input: DestinationInput): Promise<BillingActionResult> {
  await requirePermission("billing_edit");
  if (!input.officeName.trim() && !input.contactId) {
    return { ok: false, message: "作業所名か担当者のどちらかを入れてください。" };
  }
  let closing: number | null = null;
  if (input.closingDay !== "") {
    closing = Number(input.closingDay);
    if (!Number.isInteger(closing) || closing < 1 || closing > 31) {
      return { ok: false, message: "締日は1〜31（31＝末日）で選んでください。" };
    }
  }

  const row = {
    office_name: text(input.officeName),
    contact_id: input.contactId || null,
    address: text(input.address),
    closing_day: closing,
    invoice_due_note: text(input.invoiceDueNote),
    payment_note: text(input.paymentNote),
    uses_designated_invoice: input.designatedInvoice === "" ? null : input.designatedInvoice === "yes",
    delivery_note: text(input.deliveryNote),
    note: text(input.note),
    status: input.active ? "active" : "inactive",
  };
  const supabase = await createClient();
  const { error, count } = input.id
    ? await supabase.from("billing_destinations").update(row, { count: "exact" }).eq("id", input.id)
    : await supabase
        .from("billing_destinations")
        .insert({ ...row, customer_id: input.customerId }, { count: "exact" });
  if (error) {
    if (error.code === "23503") return { ok: false, message: "その担当者はこの取引先の担当者ではありません。" };
    return { ok: false, message: toMessage(error) };
  }
  if (!count) return { ok: false, message: "保存できませんでした（もう消されています）。" };
  refresh();
  return { ok: true };
}

export async function saveWorkTitle(input: {
  id: string | null;
  customerId: string;
  /** 空＝請求先を分けない（取引先へ直接） */
  destinationId: string;
  name: string;
  note: string;
  active: boolean;
}): Promise<BillingActionResult> {
  await requirePermission("billing_edit");
  if (!input.name.trim()) return { ok: false, message: "工事件名を入れてください。" };

  const row = {
    destination_id: input.destinationId || null,
    name: input.name.trim(),
    note: text(input.note),
    status: input.active ? "active" : "inactive",
  };
  const supabase = await createClient();
  const { error, count } = input.id
    ? await supabase.from("work_titles").update(row, { count: "exact" }).eq("id", input.id)
    : await supabase.from("work_titles").insert({ ...row, customer_id: input.customerId }, { count: "exact" });
  if (error) {
    if (error.code === "23505") return { ok: false, message: "同じ請求先に、同じ工事件名がもうあります。" };
    if (error.code === "23503") return { ok: false, message: "その請求先はこの取引先のものではありません。" };
    return { ok: false, message: toMessage(error) };
  }
  if (!count) return { ok: false, message: "保存できませんでした（もう消されています）。" };
  refresh();
  return { ok: true };
}

/** 作り間違えたものを消す。使っているものは DB が拒む（過去の請求の単位が消えるため） */
export async function deleteBillingItem(input: {
  kind: "destination" | "title";
  id: string;
}): Promise<BillingActionResult> {
  await requirePermission("billing_edit");
  const supabase = await createClient();
  const { error, count } = await supabase
    .from(input.kind === "destination" ? "billing_destinations" : "work_titles")
    .delete({ count: "exact" })
    .eq("id", input.id);
  if (error) {
    if (error.code === "23503") {
      return {
        ok: false,
        message:
          input.kind === "destination"
            ? "工事件名か現場が付いているため消せません。もう使わないなら［直す］で停止にしてください。"
            : "現場が付いているため消せません（過去に付いていた現場も含みます）。もう使わないなら［直す］で停止にしてください。",
      };
    }
    return { ok: false, message: toMessage(error) };
  }
  if (!count) return { ok: false, message: "消せませんでした（もう消されています）。" };
  refresh();
  return { ok: true };
}

/** 現場をまとめて付ける。1件でも付かなければ全部やめる（DB 関数の中で1回の処理） */
export async function linkSites(input: {
  customerId: string;
  siteIds: string[];
  /** 「t:工事件名」「d:請求先」「none」＝工事件名は不要 */
  target: string;
  /** 空＝それぞれの現場の最初の配置日から */
  effectiveFrom: string;
}): Promise<BillingActionResult> {
  await requirePermission("billing_edit");
  if (input.siteIds.length === 0) return { ok: false, message: "現場を選んでください。" };
  const kind = input.target.slice(0, 2);
  if (input.target !== "none" && kind !== "t:" && kind !== "d:") {
    return { ok: false, message: "付ける先を選んでください。" };
  }
  if (input.effectiveFrom && !DATE.test(input.effectiveFrom)) {
    return { ok: false, message: "日付の形が正しくありません。" };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("link_sites_to_billing", {
    p_customer_id: input.customerId,
    p_site_ids: input.siteIds,
    p_work_title_id: kind === "t:" ? input.target.slice(2) : null,
    p_destination_id: kind === "d:" ? input.target.slice(2) : null,
    p_from: input.effectiveFrom || null,
  });
  if (error) {
    if (error.code === "23505") {
      return {
        ok: false,
        message: "同じ日から始まるひも付けがもうあります。間違って付けたものなら、履歴の［外す］で外してから付け直してください。",
      };
    }
    if (error.code === "P0002") {
      return { ok: false, message: "この取引先の現場ではないものが混ざっています。画面を開き直してください。" };
    }
    if (error.code === "23503") return { ok: false, message: "付ける先が見つかりません。画面を開き直してください。" };
    return { ok: false, message: toMessage(error) };
  }
  refresh();
  return { ok: true };
}

/** ひも付けを1行外す（間違って付けたもの用。変えるときは新しい日付で付ける） */
export async function unlinkSite(input: { id: string }): Promise<BillingActionResult> {
  await requirePermission("billing_edit");
  const supabase = await createClient();
  const { error, count } = await supabase.from("site_billing_links").delete({ count: "exact" }).eq("id", input.id);
  if (error) return { ok: false, message: toMessage(error) };
  if (!count) return { ok: false, message: "外せませんでした（もう外されています）。" };
  refresh();
  return { ok: true };
}
