// 取引先単価の閲覧（2026-12-11）。設計は docs/unit-price-design.md。
//
// 🔴 何に答える画面か：西牧さん（事務）の「取引先ごとの単価を検索したい」（12/8）。
//   まず「探して、今いくらかがすぐ分かる」まで（12/8 決定2）。書き換えは次の段。
//
// 🔴 ある日の単価の引き方（設計 §2-3）：
//   〈取引先×その現場〉で effective_from ≤ その日 の最新 → 無ければ〈取引先全体〉で同じ引き方。
//   改定は行を足すだけなので、割り当ての行をそのまま並べれば推移になる。
//
// 🔴 件数は小さい（単価表 20枚前後・割り当て 数百行）。全部読んで手元で組み立てる。
//   ただし 1,000行で黙って切れるので fetchAll を通す（supabase-1000-row-cap）。
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/fetch-all";
import { compareByKana, todayInJst } from "@/lib/board-format";

export type RateJob = "traffic" | "train" | "other";
export type RateShift = "day" | "night";
export type RateDayKind = "weekday" | "saturday" | "holiday" | "weekday_saturday" | "all";
export type RateUnit = "person_day" | "hour";

export const RATE_JOB_LABEL: Record<RateJob, string> = {
  traffic: "交通誘導員",
  train: "列車見張員",
  other: "その他",
};
export const RATE_SHIFT_LABEL: Record<RateShift, string> = { day: "日勤", night: "夜勤" };
export const RATE_DAY_KIND_LABEL: Record<RateDayKind, string> = {
  weekday: "平日",
  saturday: "土曜",
  holiday: "休日",
  weekday_saturday: "平日・土曜",
  all: "全日",
};
export const RATE_UNIT_LABEL: Record<RateUnit, string> = { person_day: "人/日", hour: "時間" };

/** snake_case ＝ DB の列と一対一（types.ts の命名規則） */
export type RateCardItem = {
  id: string;
  rate_card_id: string;
  job: RateJob;
  label: string | null;
  shift: RateShift;
  day_kind: RateDayKind;
  is_overtime: boolean;
  unit: RateUnit;
  amount: number;
  sort: number;
};

export type RateCard = {
  id: string;
  name: string;
  terms: string | null;
  status: "active" | "inactive";
  items: RateCardItem[];
};

type AssignmentRaw = {
  id: string;
  customer_id: string;
  site_id: string | null;
  rate_card_id: string;
  effective_from: string;
  note: string | null;
  customer: { name: string; name_kana: string | null } | null;
  site: { name: string; short_name: string | null; status: string } | null;
};

/** 割り当て1行（推移の1行） */
export type RateAssignmentView = {
  id: string;
  effectiveFrom: string;
  cardId: string;
  cardName: string;
  /** 一覧で見せる数字（日勤・平日・交通誘導・通常・人/日）。その行が無い表は null */
  headline: number | null;
  note: string | null;
  /** 今日の時点で効いている行か */
  current: boolean;
  /** まだ始まっていない（effective_from が未来） */
  upcoming: boolean;
};

/** 左の一覧の1行 */
export type RateCustomerSummary = {
  customerId: string;
  name: string;
  nameKana: string | null;
  /** 取引先全体の今の表。全体の割り当てが無ければ null（現場ごとだけの取引先） */
  current: RateAssignmentView | null;
  /** 例外（現場ごとの割り当て）がある現場の数 */
  exceptionSites: number;
  /** 検索語が現場名に当たったとき、その現場名（どこに当たったかを見せる） */
  matchedSites: string[];
};

export type RateSiteView = {
  siteId: string;
  siteName: string;
  inactive: boolean;
  history: RateAssignmentView[];
};

export type ExtraCharge = {
  id: string;
  site_id: string | null;
  name: string;
  unit: string | null;
  amount: number | null;
  note: string | null;
};

export type CustomerContact = {
  id: string;
  site_id: string | null;
  name: string;
  department: string | null;
  tel: string | null;
  fax: string | null;
  mobile: string | null;
  email: string | null;
  note: string | null;
};

export type CustomerBilling = {
  id: string;
  name: string;
  staff_code: string | null;
  billing_name: string | null;
  invoice_registration_no: string | null;
  bill_to_address: string | null;
  closing_day: number | null;
  invoice_due_note: string | null;
  payment_note: string | null;
  uses_designated_invoice: boolean;
  billing_note: string | null;
};

export type RateCustomerDetail = {
  customer: CustomerBilling;
  /** 取引先全体の推移（新しい順） */
  history: RateAssignmentView[];
  /** 現場ごとの例外（現場名順）。各現場の推移は新しい順 */
  sites: RateSiteView[];
  extras: ExtraCharge[];
  contacts: CustomerContact[];
  /** 画面に出す単価表（今の表と、推移に出てくる表） */
  cards: Record<string, RateCard>;
  /** 現場名の対応（別途加算・担当者に現場が付いているとき） */
  siteNames: Record<string, string>;
};

export type RatesPageData = {
  today: string;
  customers: RateCustomerSummary[];
  /** 割り当てが1件も無い（移し替え前） */
  empty: boolean;
  detail: RateCustomerDetail | null;
};

/** 一覧の数字：日勤・平日・交通誘導・通常・人/日 の金額（設計 §2-1・12/10 変更①） */
export function headlineOf(card: RateCard | undefined): number | null {
  const it = card?.items.find(
    (i) =>
      i.job === "traffic" &&
      i.shift === "day" &&
      i.day_kind === "weekday" &&
      !i.is_overtime &&
      i.unit === "person_day",
  );
  return it ? it.amount : null;
}

/**
 * 推移（新しい順）に「今効いているか」を付ける。
 * 今効いているのは effective_from ≤ 今日 のうち最新の1行
 */
function toHistory(rows: AssignmentRaw[], cards: Map<string, RateCard>, today: string): RateAssignmentView[] {
  const sorted = [...rows].sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  const currentId = sorted.find((r) => r.effective_from <= today)?.id;
  return sorted.map((r) => {
    const card = cards.get(r.rate_card_id);
    return {
      id: r.id,
      effectiveFrom: r.effective_from,
      cardId: r.rate_card_id,
      cardName: card?.name ?? "（表が見つかりません）",
      headline: headlineOf(card),
      note: r.note,
      current: r.id === currentId,
      upcoming: r.effective_from > today,
    };
  });
}

export async function getRatesPageData(params: {
  q: string;
  customerId: string | null;
}): Promise<RatesPageData> {
  const supabase = await createClient();
  const today = todayInJst();

  const [assignRes, cardRes, itemRes] = await Promise.all([
    // 🔴 生成型が無いため supabase-js は埋め込みを配列と推論する。ここは unknown で受けて下で形を付ける
    fetchAll<Omit<AssignmentRaw, "customer" | "site"> & { customer: unknown; site: unknown }>((from, to) =>
      supabase
        .from("rate_assignments")
        .select(
          `id, customer_id, site_id, rate_card_id, effective_from, note,
           customer:customers ( name, name_kana ),
           site:sites ( name, short_name, status )`,
        )
        .order("id")
        .range(from, to),
    ),
    fetchAll<Omit<RateCard, "items">>((from, to) =>
      supabase.from("rate_cards").select("id, name, terms, status").order("id").range(from, to),
    ),
    fetchAll<RateCardItem>((from, to) =>
      supabase
        .from("rate_card_items")
        .select("id, rate_card_id, job, label, shift, day_kind, is_overtime, unit, amount, sort")
        .order("id")
        .range(from, to),
    ),
  ]);
  for (const r of [assignRes, cardRes, itemRes]) {
    if (r.error) throw new Error(`単価の取得に失敗しました: ${r.error.message}`);
  }

  // 多対一の埋め込みなので実際は1件のオブジェクト
  const assignments = assignRes.data as unknown as AssignmentRaw[];

  const cards = new Map<string, RateCard>();
  for (const c of cardRes.data) cards.set(c.id, { ...c, items: [] });
  for (const it of itemRes.data) cards.get(it.rate_card_id)?.items.push(it);
  for (const c of cards.values()) c.items.sort((a, b) => a.sort - b.sort);

  // ── 取引先ごとにまとめる ──────────────────────────────
  const byCustomer = new Map<string, AssignmentRaw[]>();
  for (const a of assignments) {
    const list = byCustomer.get(a.customer_id) ?? [];
    list.push(a);
    byCustomer.set(a.customer_id, list);
  }

  // 🔴 検索は取引先名・フリガナ・例外のある現場名にかける（現場名で探す人がいる ─ 案A）
  const q = params.q.trim();
  const customers: RateCustomerSummary[] = [];
  for (const [customerId, rows] of byCustomer) {
    const c = rows[0].customer;
    if (!c) continue;
    const siteRows = rows.filter((r) => r.site_id);
    const siteNames = [...new Set(siteRows.map((r) => r.site?.name ?? ""))].filter(Boolean);
    const nameHit = !q || c.name.includes(q) || (c.name_kana ?? "").includes(q);
    const matchedSites = q ? siteNames.filter((n) => n.includes(q)) : [];
    if (!nameHit && matchedSites.length === 0) continue;

    const wide = toHistory(rows.filter((r) => !r.site_id), cards, today);
    customers.push({
      customerId,
      name: c.name,
      nameKana: c.name_kana,
      current: wide.find((h) => h.current) ?? null,
      exceptionSites: new Set(siteRows.map((r) => r.site_id)).size,
      matchedSites,
    });
  }
  customers.sort((a, b) =>
    compareByKana({ name: a.name, name_kana: a.nameKana }, { name: b.name, name_kana: b.nameKana }),
  );

  // ── 開いている取引先の中身 ────────────────────────────
  // 🔴 指定が無ければ一覧の先頭を開く（押さなくても1社目が見える）
  const openId =
    params.customerId && byCustomer.has(params.customerId)
      ? params.customerId
      : (customers[0]?.customerId ?? null);
  const detail = openId ? await getDetail(openId, byCustomer.get(openId) ?? [], cards, today) : null;

  return { today, customers, empty: assignments.length === 0, detail };
}

async function getDetail(
  customerId: string,
  rows: AssignmentRaw[],
  cards: Map<string, RateCard>,
  today: string,
): Promise<RateCustomerDetail> {
  const supabase = await createClient();
  const [custRes, extraRes, contactRes] = await Promise.all([
    supabase
      .from("customers")
      .select(
        `id, name, staff_code, billing_name, invoice_registration_no, bill_to_address, closing_day,
         invoice_due_note, payment_note, uses_designated_invoice, billing_note`,
      )
      .eq("id", customerId)
      .single(),
    supabase
      .from("extra_charges")
      .select("id, site_id, name, unit, amount, note, sort")
      .eq("customer_id", customerId)
      .order("sort")
      .order("name"),
    supabase
      .from("customer_contacts")
      .select("id, site_id, name, department, tel, fax, mobile, email, note")
      .eq("customer_id", customerId)
      .order("name"),
  ]);
  if (custRes.error) throw new Error(`取引先の取得に失敗しました: ${custRes.error.message}`);
  if (extraRes.error) throw new Error(`別途加算料金の取得に失敗しました: ${extraRes.error.message}`);
  if (contactRes.error) throw new Error(`担当者の取得に失敗しました: ${contactRes.error.message}`);

  const history = toHistory(rows.filter((r) => !r.site_id), cards, today);

  const bySite = new Map<string, AssignmentRaw[]>();
  for (const r of rows) {
    if (!r.site_id) continue;
    const list = bySite.get(r.site_id) ?? [];
    list.push(r);
    bySite.set(r.site_id, list);
  }
  const siteNames: Record<string, string> = {};
  const sites: RateSiteView[] = [...bySite.entries()]
    .map(([siteId, list]) => {
      const s = list[0].site;
      siteNames[siteId] = s?.name ?? "";
      return {
        siteId,
        siteName: s?.name ?? "（現場が見つかりません）",
        inactive: s?.status === "inactive",
        history: toHistory(list, cards, today),
      };
    })
    .sort((a, b) => a.siteName.localeCompare(b.siteName, "ja"));

  // 別途加算・担当者に付いた現場の名前（割り当ての無い現場もありうる）
  const extras = (extraRes.data ?? []) as ExtraCharge[];
  const contacts = (contactRes.data ?? []) as CustomerContact[];
  const missingSiteIds = [
    ...new Set([...extras, ...contacts].map((x) => x.site_id).filter((id): id is string => !!id && !siteNames[id])),
  ];
  if (missingSiteIds.length > 0) {
    const { data } = await supabase.from("sites").select("id, name").in("id", missingSiteIds);
    for (const s of data ?? []) siteNames[s.id] = s.name;
  }

  // 画面に出す表：推移に出てくる表だけ
  const usedCardIds = new Set([...history, ...sites.flatMap((s) => s.history)].map((h) => h.cardId));
  const usedCards: Record<string, RateCard> = {};
  for (const id of usedCardIds) {
    const c = cards.get(id);
    if (c) usedCards[id] = c;
  }

  return {
    customer: custRes.data as CustomerBilling,
    history,
    sites,
    extras,
    contacts,
    cards: usedCards,
    siteNames,
  };
}
