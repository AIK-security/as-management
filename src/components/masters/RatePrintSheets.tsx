// 単価の印刷の中身：① 取引先ごとの一覧（RateList）② 取引先1社の単価表（CustomerSheet）。2026-12-28
import {
  RATE_DAY_KIND_LABEL,
  RATE_JOB_LABEL,
  RATE_LIST_COLUMNS,
  RATE_SHIFT_LABEL,
  hasMoreThanList,
  knownStart,
  listAmount,
} from "@/lib/rate-labels";
import type { RateCustomerDetail, RateListRow } from "@/lib/rates";
import { RateCardGrid, yen } from "@/components/masters/RateCardGrid";

const TH = "border border-slate-300 bg-slate-50 px-1.5 py-1 text-[11px] font-semibold text-slate-600";
const TD = "border border-slate-300 px-1.5 py-1 align-top";

function dateLabel(d: string) {
  return d.replaceAll("-", "/");
}

function Heading({ title, today }: { title: string; today: string }) {
  return (
    <div className="mb-2 flex items-baseline justify-between">
      <h1 className="text-[16px] font-semibold tracking-tight text-slate-900">{title}</h1>
      <span className="text-[11px] text-slate-500">{dateLabel(today)} 時点</span>
    </div>
  );
}

/** ① 取引先ごとの一覧 */
export function RateList({ rows, today }: { rows: RateListRow[]; today: string }) {
  if (rows.length === 0) return <p className="text-[13px] text-slate-500">今日の時点で効いている単価はありません。</p>;
  return (
    <>
      <Heading title="取引先単価 一覧" today={today} />
      <table className="w-full border-collapse text-[11px] leading-tight text-slate-900">
        <thead>
          <tr>
            <th rowSpan={3} className={`${TH} text-left`}>取引先</th>
            <th rowSpan={3} className={`${TH} text-left`}>現場</th>
            <th rowSpan={3} className={`${TH} text-left`}>単価表</th>
            <th rowSpan={3} className={TH}>稼働日から</th>
            {(["traffic", "train"] as const).map((j) => (
              <th key={j} colSpan={6} className={TH}>{RATE_JOB_LABEL[j]}</th>
            ))}
            <th rowSpan={3} className={TH}>ほか</th>
          </tr>
          <tr>
            {(["traffic", "train"] as const).flatMap((j) =>
              (["day", "night"] as const).map((s) => (
                <th key={`${j}-${s}`} colSpan={3} className={TH}>{RATE_SHIFT_LABEL[s]}</th>
              )),
            )}
          </tr>
          <tr>
            {RATE_LIST_COLUMNS.map((col) => (
              <th key={`${col.job}-${col.shift}-${col.day}`} className={TH}>{RATE_DAY_KIND_LABEL[col.day]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.customerId}-${i}`} className="break-inside-avoid">
              <td className={`${TD} font-medium`}>{r.customerName}</td>
              <td className={TD}>{r.siteName ?? "全体"}</td>
              <td className={TD}>{r.card.name}</td>
              <td className={`${TD} whitespace-nowrap`}>{dateLabel(knownStart(r.effectiveFrom) ?? "—")}</td>
              {RATE_LIST_COLUMNS.map((col) => {
                const v = listAmount(r.card, col);
                const overtime = listAmount(r.card, col, true);
                return (
                  <td
                    key={`${col.job}-${col.shift}-${col.day}`}
                    className={`${TD} whitespace-nowrap text-right font-mono tabular-nums`}
                  >
                    <div className={v === null ? "text-slate-300" : ""}>{v === null ? "—" : yen(v)}</div>
                    {/* 🔴 列を分けない。金額だけで24列になり、A4 横では読めない大きさになる */}
                    {overtime !== null && <div className="text-[10px] text-slate-600">残 {yen(overtime)}</div>}
                  </td>
                );
              })}
              <td className={`${TD} text-center`}>{hasMoreThanList(r.card) ? "あり" : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1.5 text-[11px] text-slate-500">
        上の段は1人1日あたり、「残」は残業1時間あたりの金額（円）。「ほか」が「あり」の表には、そのほかの職種などの単価もあります（単価表で確認）。「稼働日から」の「—」は、開始日の記録が無いものです。
      </p>
    </>
  );
}

/** ② 取引先1社の単価表 */
export function CustomerSheet({ d, today }: { d: RateCustomerDetail; today: string }) {
  const wide = d.history.find((h) => h.current);
  const parts = [
    ...(wide ? [{ key: "all", title: "取引先全体", h: wide }] : []),
    ...d.sites
      .filter((s) => !s.inactive)
      .flatMap((s) => {
        const h = s.history.find((x) => x.current);
        return h ? [{ key: s.siteId, title: `現場：${s.siteName}`, h }] : [];
      }),
  ];
  return (
    <>
      <Heading title={`${d.customer.name}　単価表`} today={today} />
      {parts.length === 0 && <p className="text-[13px] text-slate-500">今日の時点で効いている単価はありません。</p>}
      {parts.map((p) => (
        <section key={p.key} className="mb-4 break-inside-avoid">
          <div className="mb-1 flex flex-wrap items-baseline gap-x-3 text-[13px] text-slate-700">
            <h2 className="font-semibold text-slate-900">{p.title}</h2>
            <span>{p.h.cardName}</span>
            {knownStart(p.h.effectiveFrom) && <span>{dateLabel(p.h.effectiveFrom)} の稼働分から</span>}
          </div>
          {d.cards[p.h.cardId] && <RateCardGrid card={d.cards[p.h.cardId]} />}
        </section>
      ))}
      {d.extras.length > 0 && (
        <section className="break-inside-avoid">
          <h2 className="mb-1 text-[13px] font-semibold text-slate-900">別途加算料金</h2>
          <table className="w-full border-collapse text-[12px] leading-snug text-slate-900">
            <thead>
              <tr>
                {["名前", "現場", "金額", "単位", "メモ"].map((h) => (
                  <th key={h} className={`${TH} text-left`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.extras.map((e) => (
                <tr key={e.id}>
                  <td className={TD}>{e.name}</td>
                  <td className={TD}>{e.site_id ? (d.siteNames[e.site_id] ?? "") : "全体"}</td>
                  <td className={`${TD} font-mono tabular-nums`}>{e.amount === null ? "—" : yen(e.amount)}</td>
                  <td className={TD}>{e.unit}</td>
                  <td className={TD}>{e.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
