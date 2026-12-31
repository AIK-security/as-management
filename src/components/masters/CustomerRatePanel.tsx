// 取引先の詳細に出す「単価」の枠（2026-12-25 柴山）。
//
// 🔴 ここは「今いくらか」と［テンプレートから付ける］だけ。料金表の全体・推移・別途加算・担当者は単価画面で見る
//   （詳細画面を長くしない）。読み取りも保存も単価画面と同じものを使う＝二重に持たない。
// 🔴 出すのは［単価を見る］の権限がある人だけ（呼ぶ側で出し分け。最後の砦は RLS）
import Link from "next/link";
import { formatBoardDate } from "@/lib/board-format";
import type { RateAssignmentView, RatesPageData } from "@/lib/rates";
import { RateAssignForm } from "@/components/masters/RateEditBits";
import { yen } from "@/components/masters/RateCardGrid";

export function CustomerRatePanel({ customerId, data }: { customerId: string; data: RatesPageData }) {
  // 単価が1件も無い取引先は、見るだけの人では detail が空になる
  const d = data.detail?.customer.id === customerId ? data.detail : null;
  const edit = data.edit;
  const history = d?.history ?? [];
  const current = history.find((h) => h.current) ?? null;
  // 近い予定から順に
  const upcoming = history.filter((h) => h.upcoming).reverse();
  const siteCount = d?.sites.length ?? 0;
  const hasAny = history.length > 0 || siteCount > 0;
  const exempt = !hasAny && !!edit && customerId in edit.exemptions;

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
      <div className="mb-2 flex flex-wrap items-start gap-2">
        <h2 className="mr-auto text-[13px] font-semibold tracking-tight text-slate-900">
          単価<span className="ml-2 text-[11px] font-normal text-slate-400">（）は日勤・平日の交通誘導</span>
        </h2>
        {edit && d && (
          <RateAssignForm
            customerId={customerId}
            sites={d.siteOptions}
            cards={edit.cardOptions}
            today={data.today}
            label={hasAny ? undefined : "単価を付ける"}
          />
        )}
        {/* 見るだけの人は、単価の無い取引先を単価画面で開けない（一覧の先頭が開いてしまう） */}
        {(edit || hasAny) && (
          <Link
            href={`/masters/rates?c=${customerId}`}
            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[12px] font-medium text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100"
          >
            {edit && hasAny ? "単価画面で見る・編集する" : "単価画面で詳しく見る"}
          </Link>
        )}
      </div>

      {hasAny ? (
        <div className="flex flex-col gap-1 text-[13px] text-slate-700">
          {current ? (
            <RateLine label="今の単価" h={current} strong />
          ) : (
            <p className="text-slate-500">今日の時点で効いている、取引先全体の単価はありません。</p>
          )}
          {upcoming.map((h) => (
            <RateLine key={h.id} label="予定" h={h} />
          ))}
          {siteCount > 0 && <p>現場ごとの単価が {siteCount} 現場にあります。</p>}
        </div>
      ) : (
        <p className="text-[13px] text-slate-500">
          {exempt ? "「単価不要」にした取引先です。" : "単価はまだ付いていません。"}
        </p>
      )}
    </section>
  );
}

function RateLine({ label, h, strong = false }: { label: string; h: RateAssignmentView; strong?: boolean }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-3">
      <span className="w-14 shrink-0 text-xs font-medium text-slate-500">{label}</span>
      <span className={strong ? "font-semibold text-slate-900" : ""}>
        {h.cardName}
        {h.headline != null && <span className="font-mono tabular-nums">（{yen(h.headline)}円）</span>}
      </span>
      <span className="text-slate-500">{formatBoardDate(h.effectiveFrom)} の稼働分から</span>
      {h.note && <span className="text-slate-500">{h.note}</span>}
    </p>
  );
}
