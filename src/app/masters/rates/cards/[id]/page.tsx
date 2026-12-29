// 単価表1枚：見る・直す・新しく作る（2026-12-16）。
//   /masters/rates/cards/<id>        … その表（事務・管理者は直せる）
//   /masters/rates/cards/new         … 空の表から作る
//   /masters/rates/cards/new?from=<id> … その表を写して作る（「標準 24」から「標準 25」を作る、など）
//
// 🔴 見るだけの人（管制）には格子だけを出す。直す欄は出さない（守りは requireRole と RLS）。
import Link from "next/link";
import { notFound } from "next/navigation";
import { can, requirePermission } from "@/lib/auth";
import { getRateCard } from "@/lib/rates";
import { RateCardGrid } from "@/components/masters/RateCardGrid";
import { RateCardEditor } from "@/components/masters/RateCardEditor";

export const metadata = { title: "単価表 | AS 管制" };

export default async function RateCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string }>;
}) {
  const { profile } = await requirePermission("rates_view");
  const editable = can(profile, "rates_edit");
  const { id } = await params;
  const { from } = await searchParams;
  const isNew = id === "new";

  if (isNew && !editable) notFound();

  const loaded = isNew ? (from ? await getRateCard(from) : null) : await getRateCard(id);
  if (!isNew && !loaded) notFound();

  const back = (
    <Link href="/masters/rates/cards" className="text-xs font-medium text-indigo-700 hover:underline">
      ← 単価表の一覧へ
    </Link>
  );

  if (!editable && loaded) {
    return (
      <>
        <div>
          {back}
          <h1 className="text-base font-semibold tracking-tight text-slate-900">{loaded.card.name}</h1>
          <p className="text-xs font-medium text-slate-500">使ったことのある取引先 {loaded.customerCount} 社（過去も含む）</p>
        </div>
        <section className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
          <RateCardGrid card={loaded.card} />
        </section>
      </>
    );
  }

  // 写して作るときは名前の後ろに「（写し）」を付けておく（同じ名前は保存できないため）
  const initial = loaded
    ? {
        id: isNew ? null : loaded.card.id,
        name: isNew ? `${loaded.card.name}（写し）` : loaded.card.name,
        terms: loaded.card.terms ?? "",
        status: isNew ? ("active" as const) : loaded.card.status,
        items: loaded.card.items,
      }
    : { id: null, name: "", terms: "", status: "active" as const, items: [] };

  return (
    <>
      <div>
        {back}
        <h1 className="text-base font-semibold tracking-tight text-slate-900">
          {isNew ? (from && loaded ? `「${loaded.card.name}」を写して新しい表を作る` : "新しい表を作る") : "単価表を直す"}
          {!isNew && initial.status === "inactive" && (
            <span className="ml-2 rounded bg-slate-200 px-1.5 text-[11px] font-semibold text-slate-600">アーカイブ済み</span>
          )}
        </h1>
      </div>
      <RateCardEditor initial={initial} customerCount={isNew ? 0 : (loaded?.customerCount ?? 0)} />
    </>
  );
}
