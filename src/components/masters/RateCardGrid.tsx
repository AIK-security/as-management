// 単価表の中身を格子で見せる（2026-12-11）。
//
// 🔴 表の形は1つではない（unit-price-design.md §1-2：16マス／24マス／平日・休日のみ／誘導員A・B…）。
//   標準の形（2職種 × 日勤・夜勤 × 平日・土曜・休日 × 通常／残業）を格子で見せ、空のマスは「—」。
//   格子に入らない行（その他の職種・「平日・土曜」「全日」・時間単価）は下に行の一覧で出す。
//   値が1つも無い行（残業の無い表の残業行など）は出さない。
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
} from "@/lib/rates";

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
  return (
    i.job !== "other" &&
    i.unit === "person_day" &&
    (i.day_kind === "weekday" || i.day_kind === "saturday" || i.day_kind === "holiday")
  );
}

export function RateCardGrid({ card }: { card: RateCard }) {
  const cell = (job: RateJob, overtime: boolean, shift: RateShift, day: RateDayKind) =>
    card.items.find(
      (i) => inGrid(i) && i.job === job && i.is_overtime === overtime && i.shift === shift && i.day_kind === day,
    );
  const rows = GRID_ROWS.filter((r) =>
    GRID_SHIFTS.some((s) => GRID_DAYS.some((d) => cell(r.job, r.overtime, s, d))),
  );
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
                  GRID_DAYS.map((d, i) => (
                    <th
                      key={`${s}-${d}`}
                      className={`border-b border-slate-200 px-3 py-1 text-right ${i === 0 ? "border-l" : ""}`}
                    >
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
                    GRID_DAYS.map((d, i) => {
                      const it = cell(r.job, r.overtime, s, d);
                      return (
                        <td
                          key={`${s}-${d}`}
                          className={`px-3 py-1.5 text-right font-mono tabular-nums ${i === 0 ? "border-l border-slate-200" : ""} ${
                            it ? "font-semibold text-slate-900" : "text-slate-300"
                          }`}
                        >
                          {it ? yen(it.amount) : "—"}
                        </td>
                      );
                    }),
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
          <table className="w-full border-collapse text-[13px] leading-snug">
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
                    {yen(i.amount)}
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
