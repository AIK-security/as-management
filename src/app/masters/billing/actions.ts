// 請求先・工事件名の書き込み（2026-12-24）。［請求先・工事件名を編集］の権限がある人だけ。
//
// 🔴 認可は3枚重ね。ここは2枚目の関門（requirePermission("billing_edit")）。
//   最後の砦は RLS（20261224000000_billing_hierarchy.sql）。
"use server";

import { refresh } from "next/cache";
import { requirePermission } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export type BillingActionResult = { ok: true } | { ok: false; message: string };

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
  /** 登録済みの担当者。newContact があるときは見ない */
  contactId: string;
  /** ［＋ 担当者を追加］で入れた人。無ければ null */
  newContact: { name: string; department: string; tel: string } | null;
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
  if (input.newContact && !input.newContact.name.trim()) {
    return { ok: false, message: "追加する担当者の氏名を入れてください。" };
  }
  if (!input.officeName.trim() && !input.contactId && !input.newContact) {
    return { ok: false, message: "作業所名か担当者のどちらかを入れてください。" };
  }
  let closing: number | null = null;
  if (input.closingDay !== "") {
    closing = Number(input.closingDay);
    if (!Number.isInteger(closing) || closing < 1 || closing > 31) {
      return { ok: false, message: "締日は1〜31（31＝末日）で選んでください。" };
    }
  }

  const supabase = await createClient();
  let contactId = input.contactId || null;
  if (input.newContact) {
    const added = await addContact(supabase, input.customerId, input.newContact);
    if (!added.ok) return added;
    contactId = added.id;
  }
  // 担当者は登録できたのに請求先が保存できなかったとき、もう一度押して二重に足さないように伝える
  const fail = (message: string): BillingActionResult => {
    if (!input.newContact) return { ok: false, message };
    refresh();
    return { ok: false, message: `${message} 担当者は登録できているので、一覧から選んでください。` };
  };

  const row = {
    office_name: text(input.officeName),
    contact_id: contactId,
    address: text(input.address),
    closing_day: closing,
    invoice_due_note: text(input.invoiceDueNote),
    payment_note: text(input.paymentNote),
    uses_designated_invoice: input.designatedInvoice === "" ? null : input.designatedInvoice === "yes",
    delivery_note: text(input.deliveryNote),
    note: text(input.note),
    status: input.active ? "active" : "inactive",
  };
  const { error, count } = input.id
    ? await supabase.from("billing_destinations").update(row, { count: "exact" }).eq("id", input.id)
    : await supabase
        .from("billing_destinations")
        .insert({ ...row, customer_id: input.customerId }, { count: "exact" });
  if (error) {
    if (error.code === "23503") return fail("その担当者はこの取引先の担当者ではありません。");
    return fail(toMessage(error));
  }
  if (!count) return fail("保存できませんでした（もう消されています）。");
  refresh();
  return { ok: true };
}

/** 空白と全角・半角の違いを無視して比べる */
const sameKey = (s: string | null) => (s ?? "").normalize("NFKC").replace(/\s/g, "");

/** 担当者を足す。氏名と部署が同じ人がいれば足さない（同じ人を二重に登録しないため） */
async function addContact(
  supabase: Awaited<ReturnType<typeof createClient>>,
  customerId: string,
  c: { name: string; department: string; tel: string },
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const { data: existing, error: readError } = await supabase
    .from("customer_contacts")
    .select("name, department")
    .eq("customer_id", customerId)
    .limit(1000);
  if (readError) return { ok: false, message: toMessage(readError) };
  if (existing.some((x) => sameKey(x.name) === sameKey(c.name) && sameKey(x.department) === sameKey(c.department))) {
    return {
      ok: false,
      message: "同じ氏名・部署の担当者がもう登録されています。一覧から選んでください（別の人なら部署を入れてください）。",
    };
  }
  const { data, error } = await supabase
    .from("customer_contacts")
    .insert({ customer_id: customerId, name: c.name.trim(), department: text(c.department), tel: text(c.tel) })
    .select("id")
    .single();
  if (error) return { ok: false, message: toMessage(error) };
  return { ok: true, id: data.id };
}

export async function saveWorkTitle(input: {
  id: string | null;
  customerId: string;
  /** 空＝請求先を分けない（取引先へ直接） */
  destinationId: string;
  name: string;
  note: string;
  active: boolean;
  /** 追加のとき［現場名から選ぶ］で選んだ現場。追加と同時に紐づける */
  siteId: string | null;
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
  const { data, error } = input.id
    ? await supabase.from("work_titles").update(row).eq("id", input.id).select("id").maybeSingle()
    : await supabase
        .from("work_titles")
        .insert({ ...row, customer_id: input.customerId })
        .select("id")
        .single();
  if (error) {
    if (error.code === "23505") return { ok: false, message: "同じ請求先に、同じ工事件名がもうあります。" };
    if (error.code === "23503") return { ok: false, message: "その請求先はこの取引先のものではありません。" };
    return { ok: false, message: toMessage(error) };
  }
  if (!data) return { ok: false, message: "保存できませんでした（もう消されています）。" };

  if (!input.id && input.siteId) {
    const linked = await linkSites({ customerId: input.customerId, siteIds: [input.siteId], workTitleId: data.id });
    if (!linked.ok) {
      refresh();
      return {
        ok: false,
        message: `工事件名は追加しましたが、現場を紐づけられませんでした。［やめる］で閉じ、［現場を追加］から紐づけてください（${linked.message}）`,
      };
    }
  }
  refresh();
  return { ok: true };
}

/** 作り間違えたものを消す。使っているものは DB が拒む */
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
            ? "工事件名があるため消せません。もう使わないなら［編集］で停止にしてください。"
            : "現場が紐づいているため消せません。先に現場を外すか、もう使わないなら［編集］で停止にしてください。",
      };
    }
    return { ok: false, message: toMessage(error) };
  }
  if (!count) return { ok: false, message: "消せませんでした（もう消されています）。" };
  refresh();
  return { ok: true };
}

/** 現場をまとめて紐づける。別の取引先の現場が混ざっていれば全部やめる（DB 関数の中で1回の処理） */
export async function linkSites(input: {
  customerId: string;
  siteIds: string[];
  workTitleId: string;
}): Promise<BillingActionResult> {
  await requirePermission("billing_edit");
  if (input.siteIds.length === 0) return { ok: false, message: "現場を選んでください。" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("link_sites_to_title", {
    p_customer_id: input.customerId,
    p_site_ids: input.siteIds,
    p_work_title_id: input.workTitleId,
  });
  if (error) {
    if (error.code === "P0002") {
      return { ok: false, message: "この取引先の現場ではないものが混ざっています。画面を開き直してください。" };
    }
    if (error.code === "23503") return { ok: false, message: "工事件名が見つかりません。画面を開き直してください。" };
    return { ok: false, message: toMessage(error) };
  }
  refresh();
  return { ok: true };
}

/** 現場を工事件名から外す */
export async function unlinkSite(input: { linkId: string }): Promise<BillingActionResult> {
  await requirePermission("billing_edit");
  const supabase = await createClient();
  const { error, count } = await supabase
    .from("site_billing_links")
    .delete({ count: "exact" })
    .eq("id", input.linkId);
  if (error) return { ok: false, message: toMessage(error) };
  if (!count) return { ok: false, message: "外せませんでした（もう外されています）。" };
  refresh();
  return { ok: true };
}
