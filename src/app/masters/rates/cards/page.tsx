// 単価表の一覧（2026-12-16）。設計 docs/unit-price-design.md §3「単価表」。
//
// 🔴 「使っている取引先」の数を出す。表の数字を直すと、その全社に（過去の分まで）効くため。
// 見られるのは単価を見られる人（RLS：can_view_rates）。作る・直すのは事務・管理者。
import Link from "next/link";
import { can, requirePermission } from "@/lib/auth";
import { getRateCardList } from "@/lib/rates";
import { yen } from "@/components/masters/RateCardGrid";
import { MasterTable, Td, Th } from "@/components/masters/MasterFrame";

export const metadata = { title: "単価表の一覧 | AS 管制" };

export default async function RateCardsPage() {
  const { profile } = await requirePermission("rates_view");
  const editable = can(profile, "rates_edit");
  const rows = await getRateCardList();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/masters/rates" className="text-xs font-medium text-indigo-700 hover:underline">
            ← 取引先単価へ
          </Link>
          <h1 className="text-base font-semibold tracking-tight text-slate-900">単価表の一覧</h1>
          <p className="text-xs font-medium text-slate-500">
            数字が同じなら、どの取引先でも同じ表を使います。改定のときは表を直さず、新しい表を作って取引先の画面で「単価を変える」から付けてください。
          </p>
        </div>
        {editable && (
          <Link
            href="/masters/rates/cards/new"
            className="flex h-9 items-center rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white transition-all duration-150 ease-in-out hover:bg-indigo-700"
          >
            新しい表を作る
          </Link>
        )}
      </div>

      <MasterTable
        head={
          <>
            <Th className="w-72">表の名前</Th>
            <Th className="w-28 text-right">日勤・平日</Th>
            <Th className="w-20 text-right">行の数</Th>
            <Th className="w-32 text-right">使っている取引先</Th>
            <Th className="w-24">状態</Th>
            <Th>{""}</Th>
          </>
        }
      >
        {rows.map((r) => (
          <tr
            key={r.id}
            className={[
              "border-b border-slate-100 transition-all duration-150 ease-in-out hover:bg-slate-50",
              r.status === "inactive" ? "text-slate-400" : "",
            ].join(" ")}
          >
            <Td>
              <Link href={`/masters/rates/cards/${r.id}`} className="font-medium text-slate-900 hover:text-indigo-700 hover:underline">
                {r.name}
              </Link>
            </Td>
            <Td className="text-right font-mono font-semibold tabular-nums">{r.headline != null ? yen(r.headline) : "—"}</Td>
            <Td className="text-right tabular-nums">{r.itemCount}</Td>
            <Td className="text-right tabular-nums">{r.customerCount > 0 ? `${r.customerCount} 社` : "—"}</Td>
            <Td>{r.status === "active" ? "使用中" : <span className="text-slate-400">使わない</span>}</Td>
            <Td className="text-right">
              <Link
                href={`/masters/rates/cards/${r.id}`}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100 hover:text-slate-800"
              >
                {editable ? "開く・直す" : "開く"}
              </Link>
              {editable && (
                <Link
                  href={`/masters/rates/cards/new?from=${r.id}`}
                  className="ml-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100 hover:text-slate-800"
                >
                  複製して作る
                </Link>
              )}
            </Td>
          </tr>
        ))}
        {rows.length === 0 && (
          <tr>
            <td colSpan={6} className="px-3 py-10 text-center text-[14px] text-slate-500">
              単価表がまだありません。
            </td>
          </tr>
        )}
      </MasterTable>
    </>
  );
}
