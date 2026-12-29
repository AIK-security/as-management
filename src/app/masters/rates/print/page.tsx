// 単価の印刷・Excel 出力の見本（2026-12-28）。
//   /masters/rates/print        … ① 取引先ごとの一覧（A4 横）
//   /masters/rates/print?c=<id> … ② 取引先1社の単価表（A4 縦）
//
// 🟠 西牧さんに「どちらの形がよいか」を選んでもらうための見本。決まったら使わない方を消す。
// 🔴 紙に出るのは data-print-area の中だけ（globals.css の @media print）。
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth";
import { getRateList, getRatesPageData } from "@/lib/rates";
import { CustomerSheet, RateList } from "@/components/masters/RatePrintSheets";
import { PrintButton } from "@/components/PrintButton";

export const metadata = { title: "単価の印刷 | AS 管制" };

const BTN =
  "flex h-9 items-center rounded-md border border-slate-300 bg-white px-3 text-[13px] font-medium text-slate-700 transition-all duration-150 ease-in-out hover:bg-slate-100";

export default async function RatePrintPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  await requirePermission("rates_view");
  const { c } = await searchParams;

  let body: React.ReactNode;
  let today: string;
  if (c) {
    const data = await getRatesPageData({ q: "", customerId: c });
    // 単価の無い取引先を指すと先頭の会社が開く作りなので、別の会社の単価を出さないよう確かめる
    if (!data.detail || data.detail.customer.id !== c) notFound();
    today = data.today;
    body = <CustomerSheet d={data.detail} today={today} />;
  } else {
    const data = await getRateList();
    today = data.today;
    body = <RateList rows={data.rows} today={today} />;
  }

  return (
    <>
      <style>{`@media print { @page { size: A4 ${c ? "portrait" : "landscape"}; margin: 10mm; } html { background: #fff; } }`}</style>
      <div className="flex items-center gap-2">
        <Link
          href={c ? `/masters/rates?c=${c}` : "/masters/rates"}
          className="mr-auto text-xs font-medium text-indigo-700 hover:underline"
        >
          ← 取引先単価へ
        </Link>
        <PrintButton className={`cursor-pointer ${BTN}`} />
        {/* 🔴 <Link> にしない。先読みでダウンロードが走るため */}
        <a href={`/masters/rates/print/csv${c ? `?c=${c}` : ""}`} className={BTN}>
          Excel用に保存（CSV）
        </a>
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-lg print:overflow-visible border border-slate-200 bg-white p-4 shadow-sm">
        <div data-print-area>{body}</div>
      </div>
    </>
  );
}
