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
import { isNewCustomer } from "@/lib/new-customer";
import { activeCardUsers } from "@/lib/rate-usage";
import { loadRateUsage } from "@/lib/rate-usage-load";

export * from "@/lib/rate-labels";
import { diffItems, headlineOf, type RateCard, type RateCardItem, type RateChange } from "@/lib/rate-labels";

type AssignmentRaw = {
  id: string;
  customer_id: string;
  site_id: string | null;
  rate_card_id: string;
  effective_from: string;
  note: string | null;
  changed_at: string;
  changed_by_name: string | null;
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
  /** 1つ前の単価との違い。いちばん古い行は null（比べる相手が無い） */
  changes: RateChange[] | null;
  /** 数字を取引先の画面で直したか（false＝テンプレートのまま） */
  customized: boolean;
  /** 最後に保存した日時と人。人は 2026-12-31 より前の行には無い */
  changedAt: string;
  changedBy: string | null;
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
  /** ［テンプレートから付ける］で選べる現場（この取引先の使用中の現場）。書き換えられる人にだけ入る */
  siteOptions: { id: string; name: string }[];
};

/** ［単価なし］の1行 */
export type UnratedCustomer = {
  customerId: string;
  name: string;
  nameKana: string | null;
  lastWorkDate: string | null;
  /** 「単価不要」の理由のメモ（印のあるものだけ。表示は exempt のときだけ） */
  exemptNote: string | null;
};

/**
 * ［単価なし］の見せ方（2026-12-18）
 *   worked＝配置が1件でもある取引先と、新しく登録した取引先（既定・12/25）／all＝配置の無い取引先も／exempt＝「単価不要」にした取引先
 *   🔴 印の付いた取引先は worked・all に出さない（［解除］まで出し直さない・柴山）
 */
export type UnratedView = "worked" | "all" | "exempt";

/** ［テンプレートから付ける］で選べる単価表（アーカイブしていないもの） */
export type RateCardOption = { id: string; name: string; headline: number | null };

export type RatesPageData = {
  today: string;
  customers: RateCustomerSummary[];
  /** 割り当てが1件も無い（移し替え前） */
  empty: boolean;
  detail: RateCustomerDetail | null;
  /** 書き換えられる人にだけ入る（事務・管理者） */
  edit: {
    cardOptions: RateCardOption[];
    /**
     * 単価がまだ1件も無い取引先（左の［単価なし］タブ・2026-12-18）。フリガナ順・検索語で絞ったもの。
     * 🔴 取引先マスタに足せばここに出る＝単価の側で取引先を別に登録しない
     */
    unrated: UnratedCustomer[];
    /** 配置が無いため既定の一覧から外した数（［配置の無い取引先も出す］で出る） */
    unratedHidden: number;
    /** 「単価不要」の印を付けた取引先（単価が無いもの）の数 */
    exemptedCount: number;
    /** 印の中身（取引先 id → 理由のメモ）。右側で［解除］を出すため */
    exemptions: Record<string, string | null>;
  } | null;
};

/**
 * 推移（新しい順）に「今効いているか」を付ける。
 * 今効いているのは effective_from ≤ 今日 のうち最新の1行
 */
function toHistory(rows: AssignmentRaw[], cards: Map<string, RateCard>, today: string): RateAssignmentView[] {
  const sorted = [...rows].sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  const currentId = sorted.find((r) => r.effective_from <= today)?.id;
  return sorted.map((r, i) => {
    const card = cards.get(r.rate_card_id);
    const older = sorted[i + 1] ? cards.get(sorted[i + 1].rate_card_id) : undefined;
    return {
      id: r.id,
      effectiveFrom: r.effective_from,
      cardId: r.rate_card_id,
      cardName: card?.name ?? "（表が見つかりません）",
      headline: headlineOf(card),
      note: r.note,
      current: r.id === currentId,
      upcoming: r.effective_from > today,
      changes: older && card ? diffItems(older.items, card.items) : null,
      customized: card?.customized ?? false,
      changedAt: r.changed_at,
      changedBy: r.changed_by_name,
    };
  });
}

/** DB の rate_cards そのまま（専用の写しは name が空） */
type CardRaw = Omit<RateCard, "items" | "name"> & { name: string | null };
const CARD_COLUMNS = "id, name, terms, status, template_id, customized";

/** 割り当ての全件と、中身の入った単価表（一覧・印刷で共用） */
async function loadAssignments(supabase: Awaited<ReturnType<typeof createClient>>) {
  const [assignRes, cardRes, itemRes] = await Promise.all([
    // 🔴 生成型が無いため supabase-js は埋め込みを配列と推論する。ここは unknown で受けて下で形を付ける
    fetchAll<Omit<AssignmentRaw, "customer" | "site"> & { customer: unknown; site: unknown }>((from, to) =>
      supabase
        .from("rate_assignments")
        .select(
          `id, customer_id, site_id, rate_card_id, effective_from, note, changed_at, changed_by_name,
           customer:customers ( name, name_kana ),
           site:sites ( name, short_name, status )`,
        )
        .order("id")
        .range(from, to),
    ),
    fetchAll<CardRaw>((from, to) => supabase.from("rate_cards").select(CARD_COLUMNS).order("id").range(from, to)),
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

  // 専用の写しは名前を持たない。元のテンプレートの名前を出す（名前を変えれば全部に効く）
  const templateNames = new Map(cardRes.data.filter((c) => !c.template_id).map((c) => [c.id, c.name ?? ""]));
  const cards = new Map<string, RateCard>();
  for (const c of cardRes.data) {
    const name = c.template_id ? (templateNames.get(c.template_id) ?? "") : (c.name ?? "");
    cards.set(c.id, { ...c, name: c.customized ? `${name}（個別）` : name, items: [] });
  }
  for (const it of itemRes.data) cards.get(it.rate_card_id)?.items.push(it);
  for (const c of cards.values()) c.items.sort((a, b) => a.sort - b.sort);

  return { assignments, cards };
}

export async function getRatesPageData(params: {
  q: string;
  customerId: string | null;
  /** 書き換えられる人か（選択肢を余分に読むかどうか） */
  editable?: boolean;
  /** 指定が無いとき一覧の先頭を開くか（［単価なし］タブでは開かない） */
  openFirst?: boolean;
  /** ［単価なし］の見せ方 */
  unratedView?: UnratedView;
}): Promise<RatesPageData> {
  const supabase = await createClient();
  const today = todayInJst();

  const { assignments, cards } = await loadAssignments(supabase);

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
  // 🔴 書き換えられる人は、単価がまだ無い取引先も開ける（そこで初めて付けるため・12/16）
  const openId =
    params.customerId && (byCustomer.has(params.customerId) || params.editable)
      ? params.customerId
      : params.openFirst === false
        ? null
        : (customers[0]?.customerId ?? null);
  const detail = openId
    ? await getDetail(openId, byCustomer.get(openId) ?? [], cards, today, !!params.editable)
    : null;

  let edit: RatesPageData["edit"] = null;
  if (params.editable) {
    // 🔴 ［単価なし］は既定で「配置が1件でもある取引先」と「新しく登録した取引先」（12/18 柴山・案A／12/25 に後者を追加）。
    //   取引先マスタは ShiftMax の全件（約600社・昔の取引先も入る）で、取引終了の印が無いため。
    //   期間で切らない：管制の入力が止まっても一覧が空にならない（6か月で切ると春に取り込み分が全部外れる）
    const [custRes, workRes, exemptRes] = await Promise.all([
      fetchAll<{ id: string; name: string; name_kana: string | null; created_at: string }>((from, to) =>
        supabase.from("customers").select("id, name, name_kana, created_at").order("id").range(from, to),
      ),
      fetchAll<{ customer_id: string; last_work_date: string }>((from, to) =>
        supabase.from("customer_last_work").select("customer_id, last_work_date").order("customer_id").range(from, to),
      ),
      fetchAll<{ customer_id: string; note: string | null }>((from, to) =>
        supabase.from("rate_exemptions").select("customer_id, note").order("customer_id").range(from, to),
      ),
    ]);
    if (custRes.error) throw new Error(`取引先の取得に失敗しました: ${custRes.error.message}`);
    if (workRes.error) throw new Error(`配置の取得に失敗しました: ${workRes.error.message}`);
    if (exemptRes.error) throw new Error(`「単価不要」の取得に失敗しました: ${exemptRes.error.message}`);

    const lastWork = new Map(workRes.data.map((x) => [x.customer_id, x.last_work_date]));
    const exemptions = new Map(exemptRes.data.map((x) => [x.customer_id, x.note]));
    const pool: UnratedCustomer[] = custRes.data
      .filter((c) => !byCustomer.has(c.id))
      .filter((c) => !q || c.name.includes(q) || (c.name_kana ?? "").includes(q))
      .sort((a, b) => compareByKana(a, b))
      .map((c) => ({
        customerId: c.id,
        name: c.name,
        nameKana: c.name_kana,
        lastWorkDate: lastWork.get(c.id) ?? null,
        exemptNote: exemptions.get(c.id) ?? null,
      }));
    const notExempt = pool.filter((c) => !exemptions.has(c.customerId));
    const exempted = pool.filter((c) => exemptions.has(c.customerId));
    const fresh = new Set(custRes.data.filter((c) => isNewCustomer(c.created_at)).map((c) => c.id));
    const worked = notExempt.filter((c) => c.lastWorkDate || fresh.has(c.customerId));
    const view = params.unratedView ?? "worked";
    const unrated = view === "all" ? notExempt : view === "exempt" ? exempted : worked;
    edit = {
      cardOptions: [...cards.values()]
        .filter((c) => c.status === "active" && !c.template_id)
        .map((c) => ({ id: c.id, name: c.name, headline: headlineOf(c) }))
        .sort((a, b) => a.name.localeCompare(b.name, "ja")),
      unrated,
      unratedHidden: notExempt.length - worked.length,
      exemptedCount: exempted.length,
      exemptions: Object.fromEntries(exemptions),
    };
  }

  return { today, customers, empty: assignments.length === 0, detail, edit };
}

async function getDetail(
  customerId: string,
  rows: AssignmentRaw[],
  cards: Map<string, RateCard>,
  today: string,
  editable: boolean,
): Promise<RateCustomerDetail | null> {
  const supabase = await createClient();
  const [custRes, extraRes, contactRes] = await Promise.all([
    supabase
      .from("customers")
      .select(
        `id, name, staff_code, billing_name, invoice_registration_no, bill_to_address, closing_day,
         invoice_due_note, payment_note, uses_designated_invoice, billing_note`,
      )
      .eq("id", customerId)
      .maybeSingle(),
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
  // URL の ?c= が存在しない取引先を指していた
  if (!custRes.data) return null;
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

  let siteOptions: { id: string; name: string }[] = [];
  if (editable) {
    const { data, error } = await supabase
      .from("sites")
      .select("id, name")
      .eq("customer_id", customerId)
      .eq("status", "active")
      .order("name")
      .limit(1000);
    if (error) throw new Error(`現場の取得に失敗しました: ${error.message}`);
    siteOptions = data ?? [];
  }

  return {
    customer: custRes.data as CustomerBilling,
    history,
    sites,
    extras,
    contacts,
    cards: usedCards,
    siteNames,
    siteOptions,
  };
}

/** 単価表の一覧の1行 */
export type RateCardListRow = {
  id: string;
  name: string;
  status: "active" | "inactive";
  headline: number | null;
  itemCount: number;
  /** 使用中の取引先の数（今日効いている＋これから始まる。数え方は rate-usage.ts） */
  customerCount: number;
};

/** 単価表（テンプレート）の一覧（/masters/rates/cards）。取引先に付けた専用の写しは出さない */
export async function getRateCardList(): Promise<RateCardListRow[]> {
  const supabase = await createClient();
  const [cardRes, itemRes, usageRes] = await Promise.all([
    fetchAll<Omit<RateCard, "items">>((from, to) =>
      supabase.from("rate_cards").select(CARD_COLUMNS).is("template_id", null).order("id").range(from, to),
    ),
    fetchAll<RateCardItem>((from, to) =>
      supabase
        .from("rate_card_items")
        .select("id, rate_card_id, job, label, shift, day_kind, is_overtime, unit, amount, sort")
        .order("id")
        .range(from, to),
    ),
    loadRateUsage(supabase),
  ]);
  for (const r of [cardRes, itemRes, usageRes]) {
    if (r.error) throw new Error(`単価表の取得に失敗しました: ${r.error.message}`);
  }
  const users = activeCardUsers(usageRes.data, todayInJst());
  return cardRes.data
    .map((c) => {
      const items = itemRes.data.filter((i) => i.rate_card_id === c.id);
      return {
        id: c.id,
        name: c.name,
        status: c.status,
        headline: headlineOf({ ...c, items }),
        itemCount: items.length,
        customerCount: users.get(c.id)?.size ?? 0,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ja"));
}

/** テンプレート1枚（編集画面）。sameCount＝付けたときの数字のままの取引先の数（過去・予定の行も含む） */
export async function getRateCard(id: string): Promise<{ card: RateCard; sameCount: number } | null> {
  const supabase = await createClient();
  const [cardRes, itemRes, countRes] = await Promise.all([
    supabase.from("rate_cards").select(CARD_COLUMNS).eq("id", id).is("template_id", null).maybeSingle(),
    supabase
      .from("rate_card_items")
      .select("id, rate_card_id, job, label, shift, day_kind, is_overtime, unit, amount, sort")
      .eq("rate_card_id", id)
      .order("sort"),
    supabase.rpc("rate_template_same_count", { p_id: id }),
  ]);
  if (cardRes.error) throw new Error(`単価表の取得に失敗しました: ${cardRes.error.message}`);
  if (itemRes.error) throw new Error(`単価表の取得に失敗しました: ${itemRes.error.message}`);
  if (countRes.error) throw new Error(`単価表の取得に失敗しました: ${countRes.error.message}`);
  if (!cardRes.data) return null;
  return {
    card: { ...(cardRes.data as Omit<RateCard, "items">), items: (itemRes.data ?? []) as RateCardItem[] },
    sameCount: (countRes.data as number | null) ?? 0,
  };
}

/** 印刷・Excel 用の一覧の1行（取引先全体、または現場ごとの例外）。今日の時点で効いているものだけ */
export type RateListRow = {
  customerId: string;
  customerName: string;
  /** null＝取引先全体 */
  siteName: string | null;
  effectiveFrom: string;
  card: RateCard;
};

/** 取引先ごとの今の単価（/masters/rates/print）。取引先のフリガナ順、同じ取引先の中は 全体 → 現場名順 */
export async function getRateList(): Promise<{ today: string; rows: RateListRow[] }> {
  const supabase = await createClient();
  const today = todayInJst();
  const { assignments, cards } = await loadAssignments(supabase);

  // 〈取引先×現場〉ごとに、始まっているもののうち最新の1行
  const latest = new Map<string, AssignmentRaw>();
  for (const a of assignments) {
    if (a.effective_from > today) continue;
    const key = `${a.customer_id}|${a.site_id ?? ""}`;
    const cur = latest.get(key);
    if (!cur || a.effective_from > cur.effective_from) latest.set(key, a);
  }

  const rows = [...latest.values()]
    // 終了した現場の例外は出さない
    .filter((a) => a.customer && cards.has(a.rate_card_id) && a.site?.status !== "inactive")
    .sort(
      (a, b) =>
        compareByKana(a.customer!, b.customer!) ||
        a.customer_id.localeCompare(b.customer_id) ||
        Number(!!a.site_id) - Number(!!b.site_id) ||
        (a.site?.name ?? "").localeCompare(b.site?.name ?? "", "ja"),
    )
    .map((a) => ({
      customerId: a.customer_id,
      customerName: a.customer!.name,
      siteName: a.site_id ? (a.site?.name ?? "") : null,
      effectiveFrom: a.effective_from,
      card: cards.get(a.rate_card_id)!,
    }));
  return { today, rows };
}
