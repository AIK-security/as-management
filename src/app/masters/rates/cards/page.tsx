// 単価表の一覧（2026-12-16）。設計 docs/unit-price-design.md §3「単価表」。
//
// 🔴 ここに出るのはテンプレートだけ（2026-12-31）。取引先に付けた専用の写しは出さない。
// 🔴 「使用中」＝その数字のまま（取引先の画面で直していない）今日使っている取引先＋これから使う予定の取引先（2026-12-29）。前に使っていただけの会社は数えない。
// 🔴 要らない表は［アーカイブ］で隠す（?v=archived で見る・戻す）。使用中が0社の表だけ。
// 見られるのは単価を見られる人（RLS：can_view_rates）。作る・直すのは事務・管理者。
import Link from "next/link";
import { can, requirePermission } from "@/lib/auth";
import { getRateCardList } from "@/lib/rates";
import { yen } from "@/components/masters/RateCardGrid";
import { MasterTable, Td, Th } from "@/components/masters/MasterFrame";
import { RateCardArchiveButton } from "@/components/masters/RateCardArchiveButton";

export const metadata = { title: "単価表の一覧 | AS 管制" };

export default async function RateCardsPage({ searchParams }: { searchParams: Promise<{ v?: string }> }) {
  const { profile } = await requirePermission("rates_view");
  const editable = can(profile, "rates_edit");
  const archived = (await searchParams).v === "archived";
  const all = await getRateCardList();
  const rows = all.filter((r) => (r.status === "inactive") === archived);
  const archivedCount = all.filter((r) => r.status === "inactive").length;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/masters/rates" className="text-xs font-medium text-indigo-700 hover:underline">
            ← 取引先単価へ
          </Link>
          <h1 className="text-base font-semibold tracking-tight text-slate-900">
            {archived ? "アーカイブ済みの単価表" : "単価表の一覧"}
          </h1>
          <p className="text-xs font-medium text-slate-500">
            {archived
              ? "［テンプレートから付ける］の選択肢に出ない表です。付けた取引先の単価はそのまま残っています。"
              : "単価のテンプレートです。取引先に付けると数字が写され、そのあとは取引先の画面の［編集］で直せます。ここを直しても、付けた取引先の単価は変わりません。"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={archived ? "/masters/rates/cards" : "/masters/rates/cards?v=archived"}
            className="flex h-9 items-center rounded-md border border-slate-300 bg-white px-3 text-[13px] font-medium text-slate-700 transition-all duration-150 ease-in-out hover:bg-slate-100"
          >
            {archived ? "元の一覧に戻る" : `アーカイブ済み（${archivedCount}）`}
          </Link>
          {editable && !archived && (
            <Link
              href="/masters/rates/cards/new"
              className="flex h-9 items-center rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white transition-all duration-150 ease-in-out hover:bg-indigo-700"
            >
              新しい表を作る
            </Link>
          )}
        </div>
      </div>

      <MasterTable
        head={
          <>
            <Th className="w-72">表の名前</Th>
            <Th className="w-28 text-right">日勤・平日</Th>
            <Th className="w-20 text-right">行の数</Th>
            <Th className="w-24 text-right">使用中</Th>
            <Th>{""}</Th>
          </>
        }
      >
        {rows.map((r) => (
          <tr
            key={r.id}
            className="border-b border-slate-100 transition-all duration-150 ease-in-out hover:bg-slate-50"
          >
            <Td>
              <Link href={`/masters/rates/cards/${r.id}`} className="font-medium text-slate-900 hover:text-indigo-700 hover:underline">
                {r.name}
              </Link>
            </Td>
            <Td className="text-right font-mono font-semibold tabular-nums">{r.headline != null ? yen(r.headline) : "—"}</Td>
            <Td className="text-right tabular-nums">{r.itemCount}</Td>
            <Td className="text-right tabular-nums">{r.customerCount} 社</Td>
            <Td className="text-right">
              <Link
                href={`/masters/rates/cards/${r.id}`}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100 hover:text-slate-800"
              >
                {editable ? "編集" : "開く"}
              </Link>
              {editable && (
                <Link
                  href={`/masters/rates/cards/new?from=${r.id}`}
                  className="ml-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100 hover:text-slate-800"
                >
                  複製
                </Link>
              )}
              {editable && <RateCardArchiveButton id={r.id} archived={archived} inUse={r.customerCount > 0} />}
            </Td>
          </tr>
        ))}
        {rows.length === 0 && (
          <tr>
            <td colSpan={5} className="px-3 py-10 text-center text-[14px] text-slate-500">
              {archived ? "アーカイブ済みの単価表はありません。" : "単価表がありません。"}
            </td>
          </tr>
        )}
      </MasterTable>
    </>
  );
}
