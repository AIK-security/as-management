// 単価表の中身を格子で見せる（2026-12-11）。
//
// 🔴 表の形は1つではない（unit-price-design.md §1-2：16マス／24マス／平日・休日のみ／誘導員A・B…）。
//   標準の形（2職種 × 日勤・夜勤 × 平日・土曜・休日 × 通常／残業）を格子で見せ、空のマスは「—」。
//   「全日」は3列を、「平日・土曜」は2列をまたいで1マスで出す（見積書の残業・17.5 の表の残業）。
//   🔴 残業は時間単価のことが多い（見積書「残業 時間 ¥3,800」）。時間単価は「/時」を付けて格子に出す。
//   格子に入らない行（その他の職種・通常の時間単価）は下に行の一覧で出す。
//   値が1つも無い行（残業の無い表の残業行など）は出さない。
// 🔴 縦線は全部の列の間に入れる（12/11 柴山「縦の罫線が無いところがあって見づらい」）。
//   金額の格子は列を縦に追って読むので、共通デザインルールの「横線だけ」の例外にする。
import {
  RATE_DAY_KIND_LABEL,
  RATE_JOB_LABEL,
  RATE_SHIFT_LABEL,
  RATE_UNIT_LABEL,
  type RateCard,
  type RateCardItem,
  type RateDayKind,
  type RateJob,
  type RateShift,
} from "@/lib/rate-labels";

const GRID_ROWS: { job: RateJob; overtime: boolean }[] = [
  { job: "traffic", overtime: false },
  { job: "traffic", overtime: true },
  { job: "train", overtime: false },
  { job: "train", overtime: true },
];
const GRID_SHIFTS: RateShift[] = ["day", "night"];
const GRID_DAYS: RateDayKind[] = ["weekday", "saturday", "holiday"];

export function yen(n: number): string {
  return n.toLocaleString("ja-JP");
}

function inGrid(i: RateCardItem): boolean {
  // 通常は人/日だけ。残業は時間単価も格子に入れる
  return i.job !== "other" && (i.unit === "person_day" || i.is_overtime);
}

/** 1つの勤務帯（3列）に並べるマス。「全日」は3列、「平日・土曜」は2列をまたぐ */
type Segment = { key: string; span: number; item: RateCardItem | undefined };

function segmentsOf(items: RateCardItem[]): Segment[] {
  const by = (d: RateDayKind) => items.find((i) => i.day_kind === d);
  const all = by("all");
  if (all) return [{ key: "all", span: 3, item: all }];
  const ws = by("weekday_saturday");
  if (ws) return [{ key: "ws", span: 2, item: ws }, { key: "holiday", span: 1, item: by("holiday") }];
  return GRID_DAYS.map((d) => ({ key: d, span: 1, item: by(d) }));
}

export function RateCardGrid({
  card,
  renderAmount = (i) => yen(i.amount),
}: {
  card: RateCard;
  /** 金額の出し方。取引先の［編集］では入力欄に差し替える */
  renderAmount?: (item: RateCardItem) => React.ReactNode;
}) {
  const cellItems = (job: RateJob, overtime: boolean, shift: RateShift) =>
    card.items.filter((i) => inGrid(i) && i.job === job && i.is_overtime === overtime && i.shift === shift);
  const rows = GRID_ROWS.filter((r) => GRID_SHIFTS.some((s) => cellItems(r.job, r.overtime, s).length > 0));
  const others = card.items.filter((i) => !inGrid(i));

  if (card.items.length === 0) {
    return <p className="text-[13px] text-slate-500">この表には単価が入っていません。</p>;
  }

  return (
    <div className="flex flex-col gap-2">
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-slate-200">
          <table className="w-full border-collapse text-[13px] leading-snug">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>
                <th rowSpan={2} className="border-b border-slate-200 px-3 py-1.5 text-left">
                  職種
                </th>
                {GRID_SHIFTS.map((s) => (
                  <th key={s} colSpan={3} className="border-b border-l border-slate-200 px-3 py-1 text-center">
                    {RATE_SHIFT_LABEL[s]}
                  </th>
                ))}
              </tr>
              <tr>
                {GRID_SHIFTS.flatMap((s) =>
                  GRID_DAYS.map((d) => (
                    <th key={`${s}-${d}`} className="border-b border-l border-slate-200 px-3 py-1 text-right">
                      {RATE_DAY_KIND_LABEL[d]}
                    </th>
                  )),
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.job}-${r.overtime}`} className="border-b border-slate-100 last:border-b-0">
                  <th scope="row" className="whitespace-nowrap px-3 py-1.5 text-left font-medium text-slate-700">
                    {RATE_JOB_LABEL[r.job]}
                    {r.overtime && <span className="ml-1 text-xs font-medium text-amber-600">残業</span>}
                  </th>
                  {GRID_SHIFTS.flatMap((s) =>
                    segmentsOf(cellItems(r.job, r.overtime, s)).map((seg) => (
                      <td
                        key={`${s}-${seg.key}`}
                        colSpan={seg.span}
                        className={`border-l border-slate-200 px-3 py-1.5 font-mono tabular-nums ${
                          seg.span > 1 ? "text-center" : "text-right"
                        } ${seg.item ? "font-semibold text-slate-900" : "text-slate-300"}`}
                      >
                        {seg.item ? renderAmount(seg.item) : "—"}
                        {seg.item?.unit === "hour" && (
                          <span className="ml-0.5 font-sans text-[11px] font-medium text-slate-500">/時</span>
                        )}
                      </td>
                    )),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {others.length > 0 && (
        <div className="rounded-md border border-slate-200">
          <div className="border-b border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-500">
            {rows.length > 0 ? "そのほかの単価" : "単価"}
          </div>
          <table className="w-full border-collapse text-[13px] leading-snug [&_td]:border-l [&_th]:border-l [&_td:first-child]:border-l-0 [&_th:first-child]:border-l-0 [&_td]:border-slate-200 [&_th]:border-slate-200">
            <tbody>
              {others.map((i) => (
                <tr key={i.id} className="border-b border-slate-100 last:border-b-0">
                  <td className="px-3 py-1.5 text-slate-700">
                    {i.job === "other" ? i.label : RATE_JOB_LABEL[i.job]}
                    {i.is_overtime && <span className="ml-1 text-xs font-medium text-amber-600">残業</span>}
                  </td>
                  <td className="px-3 py-1.5 text-slate-600">{RATE_SHIFT_LABEL[i.shift]}</td>
                  <td className="px-3 py-1.5 text-slate-600">{RATE_DAY_KIND_LABEL[i.day_kind]}</td>
                  <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                    {renderAmount(i)}
                    <span className="ml-1 text-xs font-medium text-slate-500">円/{RATE_UNIT_LABEL[i.unit]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {card.terms && (
        <p className="whitespace-pre-wrap rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] leading-snug text-slate-600">
          {card.terms}
        </p>
      )}
    </div>
  );
}
