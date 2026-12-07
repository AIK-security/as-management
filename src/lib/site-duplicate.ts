// 同じ得意先に同じ名前の現場が既にあるか（2026-12-07）
//
// 🔴 なぜ要るのか
//   本番に〈得意先 × 現場名〉が同じ現場が4組できていた（腰越・若林・狛江・神奈川新町）。
//   現場は〈現場名 × 得意先〉で1件と決めてある（2026-10-02）のに、作る側が何も見ていなかった。
//   ・「現場を追加」で候補を選ばずに名前を打つと、同名があっても新しい現場ができる
//   ・現場を作った直後に枠の作成が失敗すると、現場だけが残り、やり直すと2件目ができる
//   重複すると盤面・週表で同じ現場が2行に割れ、経験・NG も片方にしか付かない。
//
// 🔴 名前は全角半角（NFKC）と空白をそろえて比べる。
//   本番の重複を洗い出した SQL（regexp_replace(normalize(name, NFKC), '\s', '', 'g')）と同じ比べ方。
//
// ⚠️ DB の一意制約ではない。既存の4組をまとめるまで制約は張れないため、まずアプリで止める。
//   2人が同時に同じ名前を作れば、すり抜けうる（管制は2名なので実害は小さい）。

import type { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;

export type SameNameSite = {
  id: string;
  name: string;
  site_code: string;
  status: string;
  jurisdiction_id: string;
  customerName: string | null;
};

/** 比較用に名前をそろえる（全角半角・空白の違いを消す） */
export function normalizeSiteName(name: string): string {
  return name.normalize("NFKC").replace(/\s+/g, "");
}

/**
 * 同じ得意先に、そろえた名前が同じ現場があれば返す。無ければ null。
 * 停止中の現場も見る（停止中を知らずに作り直すと、やはり2件になる）。
 */
export async function findSameNameSite(
  supabase: Client,
  customerId: string,
  name: string,
): Promise<{ site: SameNameSite | null; error: { code?: string; message: string } | null }> {
  // 1得意先あたりの現場は多くて数十件。1,000行の上限には届かない
  const { data, error } = await supabase
    .from("sites")
    .select("id, name, site_code, status, jurisdiction_id, customer:customers ( name )")
    .eq("customer_id", customerId)
    .order("status") // active を先に
    .order("site_code");
  if (error) return { site: null, error };

  const target = normalizeSiteName(name);
  const rows = (data ?? []) as unknown as (Omit<SameNameSite, "customerName"> & {
    customer: { name: string } | null;
  })[];
  const hit = rows.find((r) => normalizeSiteName(r.name) === target);
  if (!hit) return { site: null, error: null };

  const { customer, ...rest } = hit;
  return { site: { ...rest, customerName: customer?.name ?? null }, error: null };
}
