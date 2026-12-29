// 単価の一覧・単価表の CSV（Excel で開く用・2026-12-28）。中身は印刷の画面（../page.tsx）と同じ。
import { requirePermission } from "@/lib/auth";
import { toCsvWithBom } from "@/lib/csv";
import {
  RATE_DAY_KIND_LABEL,
  RATE_JOB_LABEL,
  RATE_LIST_COLUMNS,
  RATE_SHIFT_LABEL,
  RATE_UNIT_LABEL,
  getRateList,
  getRatesPageData,
  hasMoreThanList,
  knownStart,
  listAmount,
} from "@/lib/rates";

export async function GET(request: Request) {
  await requirePermission("rates_view");
  const customerId = new URL(request.url).searchParams.get("c");
  return customerId ? customerCsv(customerId) : listCsv();
}

function columnLabel(c: (typeof RATE_LIST_COLUMNS)[number]) {
  return `${RATE_JOB_LABEL[c.job]} ${RATE_SHIFT_LABEL[c.shift]} ${RATE_DAY_KIND_LABEL[c.day]}`;
}

async function listCsv() {
  const { today, rows } = await getRateList();
  const header = [
    "取引先",
    "現場",
    "単価表",
    "稼働日から",
    ...RATE_LIST_COLUMNS.map((c) => columnLabel(c)),
    ...RATE_LIST_COLUMNS.map((c) => `残業 ${columnLabel(c)}（1時間）`),
    "ほかの単価",
  ];
  const body = rows.map((r) => [
    r.customerName,
    r.siteName ?? "全体",
    r.card.name,
    knownStart(r.effectiveFrom) ?? "",
    ...RATE_LIST_COLUMNS.map((c) => String(listAmount(r.card, c) ?? "")),
    ...RATE_LIST_COLUMNS.map((c) => String(listAmount(r.card, c, true) ?? "")),
    hasMoreThanList(r.card) ? "あり" : "",
  ]);
  return csv([header, ...body], `取引先単価一覧_${today}.csv`);
}

async function customerCsv(customerId: string) {
  const { today, detail: d } = await getRatesPageData({ q: "", customerId });
  if (!d || d.customer.id !== customerId) return new Response("この取引先の単価はありません。", { status: 404 });

  const targets = [
    { name: "全体", history: d.history },
    ...d.sites.filter((s) => !s.inactive).map((s) => ({ name: s.siteName, history: s.history })),
  ];
  const rows = targets.flatMap((t) => {
    const h = t.history.find((x) => x.current);
    const card = h && d.cards[h.cardId];
    if (!h || !card) return [];
    return card.items.map((i) => [
      d.customer.name,
      t.name,
      h.cardName,
      knownStart(h.effectiveFrom) ?? "",
      i.job === "other" ? (i.label ?? "") : RATE_JOB_LABEL[i.job],
      RATE_SHIFT_LABEL[i.shift],
      RATE_DAY_KIND_LABEL[i.day_kind],
      i.is_overtime ? "残業" : "通常",
      String(i.amount),
      `円/${RATE_UNIT_LABEL[i.unit]}`,
      "",
    ]);
  });
  const extras = d.extras.map((e) => [
    d.customer.name,
    e.site_id ? (d.siteNames[e.site_id] ?? "") : "全体",
    "別途加算",
    "",
    e.name,
    "",
    "",
    "",
    e.amount === null ? "" : String(e.amount),
    e.unit ?? "",
    e.note ?? "",
  ]);
  const header = ["取引先", "現場", "単価表", "稼働日から", "職種・名前", "勤務", "曜日", "区分", "金額", "単位", "メモ"];
  // ファイル名に使えない文字は置き換える
  return csv([header, ...rows, ...extras], `単価表_${d.customer.name.replace(/[\\/:*?"<>|]/g, "_")}_${today}.csv`);
}

function csv(rows: string[][], fileName: string) {
  return new Response(toCsvWithBom(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="rates.csv"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Cache-Control": "no-store",
    },
  });
}
