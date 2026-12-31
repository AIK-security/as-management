// 単価表が「使用中」の取引先の数え方（2026-12-29）。一覧とアーカイブの判定で同じものを使う。
//
// 🔴 数えるのは「今日効いている」か「これから始まる」割り当てだけ。前に使っていただけの取引先は数えない。
//   表を直すときの注意に出す数（過去も含む・getRateCard の customerCount）とは別物。
//   数字を直すと過去の単価も変わるので、あちらは過去も数える。

// 🔴 2026-12-31：付けた単価は専用の写しになった。数えるのは写しの元（テンプレート）で、
//   取引先の画面で直接直したもの（customized）は、もうその表の数字ではないので数えない。

export type RateUsageRow = {
  /** 写しの元のテンプレート。直接直してあれば null */
  templateId: string | null;
  customer_id: string;
  site_id: string | null;
  effective_from: string;
};

/** テンプレート id → 使用中の取引先 id。同じ取引先は何現場で使っていても1社 */
export function activeCardUsers(rows: RateUsageRow[], today: string): Map<string, Set<string>> {
  // 〈取引先×現場〉ごとに、始まっているもののうち最新の1行が「今日効いている」
  const latest = new Map<string, RateUsageRow>();
  const alive: RateUsageRow[] = [];
  for (const r of rows) {
    if (r.effective_from > today) {
      alive.push(r);
      continue;
    }
    const key = `${r.customer_id}|${r.site_id ?? ""}`;
    const cur = latest.get(key);
    if (!cur || r.effective_from > cur.effective_from) latest.set(key, r);
  }
  alive.push(...latest.values());

  const users = new Map<string, Set<string>>();
  for (const r of alive) {
    if (!r.templateId) continue;
    const set = users.get(r.templateId) ?? new Set<string>();
    set.add(r.customer_id);
    users.set(r.templateId, set);
  }
  return users;
}
