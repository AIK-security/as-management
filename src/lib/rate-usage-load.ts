// 「使用中」を数えるための割り当ての読み込み（2026-12-31）。一覧（rates.ts）とアーカイブの判定（actions.ts）で共用。
import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/fetch-all";
import type { RateUsageRow } from "@/lib/rate-usage";

type Raw = { customer_id: string; site_id: string | null; effective_from: string; card: unknown };

export async function loadRateUsage(supabase: Awaited<ReturnType<typeof createClient>>) {
  const res = await fetchAll<Raw>((from, to) =>
    supabase
      .from("rate_assignments")
      .select("customer_id, site_id, effective_from, card:rate_cards ( template_id, customized )")
      .order("id")
      .range(from, to),
  );
  const data: RateUsageRow[] = res.data.map((r) => {
    // 多対一の埋め込みなので実際は1件のオブジェクト
    const card = r.card as { template_id: string | null; customized: boolean } | null;
    return {
      customer_id: r.customer_id,
      site_id: r.site_id,
      effective_from: r.effective_from,
      templateId: card && !card.customized ? card.template_id : null,
    };
  });
  return { data, error: res.error };
}
