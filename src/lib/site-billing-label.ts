// 現場に紐づいた「請求先（作業所・担当者）」の表示（2026-12-28）。配置ボードと A表で使う。
//
// 🔴 表示だけ。どの工事件名で請求するかはここでは決めない（billing-hierarchy-design.md §7）。
// 🔴 見られる範囲は RLS（can_view_rates）が決める。既定では事務・管制・管理者の全員が見られる。
//   ［単価を見る］を個別に外した人には0件で返り、何も出ない。
// 🔴 埋め込み（join）を使わない理由と、fetchAll を通す理由は billing.ts と同じ。
import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/fetch-all";
import type { SiteBillingLabel } from "@/lib/types";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** 現場 id → 表示。請求先に紐づいていない現場は入らない */
export async function fetchSiteBillingLabels(supabase: Supabase): Promise<Map<string, SiteBillingLabel>> {
  const [linkRes, titleRes, destRes, contactRes] = await Promise.all([
    fetchAll<{ site_id: string; work_title_id: string }>((from, to) =>
      supabase.from("site_billing_links").select("site_id, work_title_id").order("id").range(from, to),
    ),
    fetchAll<{ id: string; name: string; destination_id: string | null }>((from, to) =>
      supabase
        .from("work_titles")
        .select("id, name, destination_id")
        .eq("status", "active")
        .order("id")
        .range(from, to),
    ),
    fetchAll<{ id: string; office_name: string | null; contact_id: string | null }>((from, to) =>
      supabase
        .from("billing_destinations")
        .select("id, office_name, contact_id")
        .eq("status", "active")
        .order("id")
        .range(from, to),
    ),
    fetchAll<{ id: string; name: string }>((from, to) =>
      supabase.from("customer_contacts").select("id, name").order("id").range(from, to),
    ),
  ]);

  const result = new Map<string, SiteBillingLabel>();
  // 🔴 補助の表示なので、読めなくても配置ボードは止めない。原因はログに残す
  for (const r of [linkRes, titleRes, destRes, contactRes]) {
    if (r.error) {
      console.error("請求先の表示を読めませんでした", r.error);
      return result;
    }
  }

  const contactName = new Map(contactRes.data.map((c) => [c.id, c.name]));
  const destName = new Map(
    destRes.data.map((d) => {
      const contact = d.contact_id ? (contactName.get(d.contact_id) ?? null) : null;
      const name =
        d.office_name && contact ? `${d.office_name}（${contact}）` : (d.office_name ?? contact ?? "（名前なし）");
      return [d.id, name];
    }),
  );
  const titleById = new Map(titleRes.data.map((t) => [t.id, t]));

  // 現場 → 請求先 → 工事件名
  const bySite = new Map<string, Map<string, string[]>>();
  for (const l of linkRes.data) {
    const title = titleById.get(l.work_title_id);
    if (!title?.destination_id || !destName.has(title.destination_id)) continue;
    const dests = bySite.get(l.site_id) ?? new Map<string, string[]>();
    dests.set(title.destination_id, [...(dests.get(title.destination_id) ?? []), title.name]);
    bySite.set(l.site_id, dests);
  }

  for (const [siteId, dests] of bySite) {
    const rows = [...dests]
      .map(([id, titles]) => ({ name: destName.get(id)!, titles: titles.sort((a, b) => a.localeCompare(b, "ja")) }))
      .sort((a, b) => a.name.localeCompare(b.name, "ja"));
    result.set(siteId, {
      name: rows[0].name,
      others: rows.length - 1,
      detail: rows.map((r) => `${r.name}：${r.titles.join("、")}`).join("\n"),
    });
  }
  return result;
}
