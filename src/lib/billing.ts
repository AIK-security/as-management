// 請求先・工事件名と、現場のひも付け（2026-12-24）。設計は docs/billing-hierarchy-design.md。
//
// 🔴 ある日の請求の単位の引き方：
//   その現場のひも付けで effective_from ≤ その日 の最新の1行。
//   工事件名も請求先も空の行＝「工事件名は不要」と確かめた印。行が無い＝まだ決めていない。
//
// 🔴 埋め込み（join）を使わず、表ごとに読んで手元で組み立てる。
//   複合外部キーが多く、埋め込みは「どの関係か決められない」で落ちやすい（postgrest-ambiguous-embed）。
//   どの表も数百行。1,000行で黙って切れるので fetchAll を通す。
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/fetch-all";
import { compareByKana, todayInJst } from "@/lib/board-format";

type DestinationRaw = {
  id: string;
  customer_id: string;
  office_name: string | null;
  contact_id: string | null;
  address: string | null;
  closing_day: number | null;
  invoice_due_note: string | null;
  payment_note: string | null;
  uses_designated_invoice: boolean | null;
  delivery_note: string | null;
  note: string | null;
  status: "active" | "inactive";
};
type TitleRaw = {
  id: string;
  customer_id: string;
  destination_id: string | null;
  name: string;
  note: string | null;
  status: "active" | "inactive";
};
type LinkRaw = {
  id: string;
  site_id: string;
  customer_id: string;
  work_title_id: string | null;
  destination_id: string | null;
  effective_from: string;
};
type SiteRaw = { id: string; name: string; customer_id: string | null; status: string };
type SpanRaw = { site_id: string; first_work_date: string; last_work_date: string };

/** 左の一覧の1行 */
export type BillingCustomerSummary = {
  customerId: string;
  name: string;
  nameKana: string | null;
  /** 工事件名の数 */
  titles: number;
  /** 配置があるのに、ひも付けがまだ無い現場の数 */
  unlinked: number;
  /** 検索語が現場・作業所・工事件名に当たったとき、その名前 */
  matched: string[];
};

export type SiteLinkHistory = {
  id: string;
  effectiveFrom: string;
  label: string;
  current: boolean;
  upcoming: boolean;
};

/** ひも付けのある現場 */
export type LinkedSite = {
  siteId: string;
  name: string;
  inactive: boolean;
  /** 新しい順 */
  history: SiteLinkHistory[];
  /** 最初のひも付けより前に配置があるとき、その最初の配置日（その間は決まっていない） */
  gapFrom: string | null;
};

/** まだ付いていない現場 */
export type UnlinkedSite = {
  siteId: string;
  name: string;
  inactive: boolean;
  firstWorkDate: string | null;
  lastWorkDate: string | null;
};

export type WorkTitleView = TitleRaw & { sites: LinkedSite[] };

export type BillingDestinationView = DestinationRaw & {
  /** 画面に出す名前（作業所名と担当者名） */
  label: string;
  contactName: string | null;
  titles: WorkTitleView[];
  /** 工事件名なしで、この請求先に直接付いている現場 */
  sites: LinkedSite[];
};

/** 付ける先の選択肢。value は「t:工事件名」「d:請求先」 */
export type BillingTarget = { value: string; label: string };

export type BillingCustomerDetail = {
  customer: {
    id: string;
    name: string;
    closing_day: number | null;
    invoice_due_note: string | null;
    payment_note: string | null;
    uses_designated_invoice: boolean;
  };
  destinations: BillingDestinationView[];
  /** 請求先を分けない工事件名（取引先へ直接） */
  looseTitles: WorkTitleView[];
  unlinked: UnlinkedSite[];
  /** 「工事件名は不要」にした現場 */
  exempt: LinkedSite[];
  targets: BillingTarget[];
  contacts: { id: string; name: string; department: string | null }[];
};

export type BillingPageData = {
  today: string;
  customers: BillingCustomerSummary[];
  detail: BillingCustomerDetail | null;
};

export const NO_TITLE_LABEL = "工事件名は不要";

function destinationLabel(d: DestinationRaw, contactName: string | null): string {
  if (d.office_name && contactName) return `${d.office_name}（${contactName}）`;
  return d.office_name ?? contactName ?? "（名前なし）";
}

/** 新しい順の行から、今日効いている行を決める。まだ始まっていなければ、いちばん早い予定の行 */
function effectiveLink(sorted: LinkRaw[], today: string): LinkRaw {
  return sorted.find((l) => l.effective_from <= today) ?? sorted[sorted.length - 1];
}

export async function getBillingPageData(params: {
  q: string;
  customerId: string | null;
  /** 工事件名なしの現場がある取引先だけ */
  onlyUnlinked: boolean;
}): Promise<BillingPageData> {
  const supabase = await createClient();
  const today = todayInJst();

  const [custRes, siteRes, spanRes, destRes, titleRes, linkRes] = await Promise.all([
    fetchAll<{ id: string; name: string; name_kana: string | null }>((from, to) =>
      supabase.from("customers").select("id, name, name_kana").order("id").range(from, to),
    ),
    fetchAll<SiteRaw>((from, to) =>
      supabase.from("sites").select("id, name, customer_id, status").order("id").range(from, to),
    ),
    fetchAll<SpanRaw>((from, to) =>
      supabase
        .from("site_work_span")
        .select("site_id, first_work_date, last_work_date")
        .order("site_id")
        .range(from, to),
    ),
    fetchAll<DestinationRaw>((from, to) =>
      supabase
        .from("billing_destinations")
        .select(
          `id, customer_id, office_name, contact_id, address, closing_day, invoice_due_note, payment_note,
           uses_designated_invoice, delivery_note, note, status`,
        )
        .order("id")
        .range(from, to),
    ),
    fetchAll<TitleRaw>((from, to) =>
      supabase
        .from("work_titles")
        .select("id, customer_id, destination_id, name, note, status")
        .order("id")
        .range(from, to),
    ),
    fetchAll<LinkRaw>((from, to) =>
      supabase
        .from("site_billing_links")
        .select("id, site_id, customer_id, work_title_id, destination_id, effective_from")
        .order("id")
        .range(from, to),
    ),
  ]);
  for (const r of [custRes, siteRes, spanRes, destRes, titleRes, linkRes]) {
    if (r.error) throw new Error(`請求先の取得に失敗しました: ${r.error.message}`);
  }

  const span = new Map(spanRes.data.map((s) => [s.site_id, s]));
  const linkedSiteIds = new Set(linkRes.data.map((l) => l.site_id));
  const sitesBy = groupBy(siteRes.data, (s) => s.customer_id ?? "");
  const destsBy = groupBy(destRes.data, (d) => d.customer_id);
  const titlesBy = groupBy(titleRes.data, (t) => t.customer_id);

  // ── 左の一覧 ─────────────────────────────────────────
  // 🔴 ふだんは「配置がある」か「請求先・工事件名がある」取引先だけ。取引先マスタは昔の会社も入って約600社ある。
  //   検索したときは全部から探す
  const q = params.q.trim();
  const customers: BillingCustomerSummary[] = [];
  for (const c of custRes.data) {
    const sites = sitesBy.get(c.id) ?? [];
    const dests = destsBy.get(c.id) ?? [];
    const titles = titlesBy.get(c.id) ?? [];
    const unlinked = sites.filter((s) => span.has(s.id) && !linkedSiteIds.has(s.id)).length;
    if (params.onlyUnlinked && unlinked === 0) continue;

    let matched: string[] = [];
    if (q) {
      const nameHit = c.name.includes(q) || (c.name_kana ?? "").includes(q);
      matched = [
        ...new Set(
          [...dests.map((d) => d.office_name ?? ""), ...titles.map((t) => t.name), ...sites.map((s) => s.name)].filter(
            (n) => n.includes(q),
          ),
        ),
      ];
      if (!nameHit && matched.length === 0) continue;
    } else if (dests.length === 0 && titles.length === 0 && !sites.some((s) => span.has(s.id))) {
      continue;
    }
    customers.push({
      customerId: c.id,
      name: c.name,
      nameKana: c.name_kana,
      titles: titles.length,
      unlinked,
      matched,
    });
  }
  customers.sort((a, b) =>
    compareByKana({ name: a.name, name_kana: a.nameKana }, { name: b.name, name_kana: b.nameKana }),
  );

  const openId = params.customerId ?? customers[0]?.customerId ?? null;
  if (!openId) return { today, customers, detail: null };

  // ── 開いている取引先の中身 ────────────────────────────
  const [custOne, contactRes] = await Promise.all([
    supabase
      .from("customers")
      .select("id, name, closing_day, invoice_due_note, payment_note, uses_designated_invoice")
      .eq("id", openId)
      .maybeSingle(),
    supabase
      .from("customer_contacts")
      .select("id, name, department")
      .eq("customer_id", openId)
      .order("name")
      .limit(1000),
  ]);
  if (custOne.error) throw new Error(`取引先の取得に失敗しました: ${custOne.error.message}`);
  if (contactRes.error) throw new Error(`担当者の取得に失敗しました: ${contactRes.error.message}`);
  // URL の ?c= が存在しない取引先を指していた
  if (!custOne.data) return { today, customers, detail: null };

  const contacts = contactRes.data ?? [];
  const contactName = new Map(contacts.map((c) => [c.id as string, c.name as string]));
  const dests = destsBy.get(openId) ?? [];
  const titles = titlesBy.get(openId) ?? [];
  const sites = [...(sitesBy.get(openId) ?? [])].sort((a, b) => a.name.localeCompare(b.name, "ja"));

  const destLabel = new Map(
    dests.map((d) => [d.id, destinationLabel(d, d.contact_id ? (contactName.get(d.contact_id) ?? null) : null)]),
  );
  const titleById = new Map(titles.map((t) => [t.id, t]));
  const titleLabel = (t: TitleRaw) =>
    t.destination_id ? `${destLabel.get(t.destination_id) ?? ""} ＞ ${t.name}` : t.name;
  const linkLabel = (l: LinkRaw) => {
    if (l.work_title_id) {
      const t = titleById.get(l.work_title_id);
      return t ? titleLabel(t) : "（工事件名が見つかりません）";
    }
    if (l.destination_id) return destLabel.get(l.destination_id) ?? "（請求先が見つかりません）";
    return NO_TITLE_LABEL;
  };

  // 現場を、いま付いている先ごとに分ける
  const linksBySite = groupBy(
    linkRes.data.filter((l) => l.customer_id === openId),
    (l) => l.site_id,
  );
  const byTarget = new Map<string, LinkedSite[]>();
  const unlinked: UnlinkedSite[] = [];
  for (const s of sites) {
    const w = span.get(s.id);
    const links = linksBySite.get(s.id);
    if (!links) {
      // 止めた現場でも、配置があれば請求は要る
      if (w || s.status === "active") {
        unlinked.push({
          siteId: s.id,
          name: s.name,
          inactive: s.status === "inactive",
          firstWorkDate: w?.first_work_date ?? null,
          lastWorkDate: w?.last_work_date ?? null,
        });
      }
      continue;
    }
    const sorted = [...links].sort((a, b) => b.effective_from.localeCompare(a.effective_from));
    const cur = effectiveLink(sorted, today);
    const first = sorted[sorted.length - 1].effective_from;
    const key = cur.work_title_id ? `t:${cur.work_title_id}` : cur.destination_id ? `d:${cur.destination_id}` : "none";
    const row: LinkedSite = {
      siteId: s.id,
      name: s.name,
      inactive: s.status === "inactive",
      history: sorted.map((l) => ({
        id: l.id,
        effectiveFrom: l.effective_from,
        label: linkLabel(l),
        current: l.id === cur.id && l.effective_from <= today,
        upcoming: l.effective_from > today,
      })),
      gapFrom: w && w.first_work_date < first ? w.first_work_date : null,
    };
    byTarget.set(key, [...(byTarget.get(key) ?? []), row]);
  }
  // 配置のある現場を先に（請求で困るのはこちら）
  unlinked.sort((a, b) => Number(!a.lastWorkDate) - Number(!b.lastWorkDate));

  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "ja");
  const activeFirst = (a: { status: string }, b: { status: string }) => a.status.localeCompare(b.status);
  const toTitle = (t: TitleRaw): WorkTitleView => ({ ...t, sites: byTarget.get(`t:${t.id}`) ?? [] });

  const destinations: BillingDestinationView[] = dests
    .map((d) => ({
      ...d,
      label: destLabel.get(d.id)!,
      contactName: d.contact_id ? (contactName.get(d.contact_id) ?? null) : null,
      titles: titles
        .filter((t) => t.destination_id === d.id)
        .map(toTitle)
        .sort((a, b) => activeFirst(a, b) || byName(a, b)),
      sites: byTarget.get(`d:${d.id}`) ?? [],
    }))
    .sort((a, b) => activeFirst(a, b) || a.label.localeCompare(b.label, "ja"));
  const looseTitles = titles
    .filter((t) => !t.destination_id)
    .map(toTitle)
    .sort((a, b) => activeFirst(a, b) || byName(a, b));

  const targets: BillingTarget[] = [
    ...destinations
      .filter((d) => d.status === "active")
      .flatMap((d) => [
        ...d.titles
          .filter((t) => t.status === "active")
          .map((t) => ({ value: `t:${t.id}`, label: `${d.label} ＞ ${t.name}` })),
        { value: `d:${d.id}`, label: `${d.label}（工事件名なし）` },
      ]),
    ...looseTitles.filter((t) => t.status === "active").map((t) => ({ value: `t:${t.id}`, label: t.name })),
  ];

  return {
    today,
    customers,
    detail: {
      customer: custOne.data as BillingCustomerDetail["customer"],
      destinations,
      looseTitles,
      unlinked,
      exempt: byTarget.get("none") ?? [],
      targets,
      contacts: contacts as BillingCustomerDetail["contacts"],
    },
  };
}

/** 現場マスタに出す「いまの請求先・工事件名」。count はひも付けの件数（取引先を変えると外れる数） */
export async function getSiteBilling(siteId: string): Promise<{ label: string | null; count: number }> {
  const supabase = await createClient();
  const today = todayInJst();
  const { data: links, error } = await supabase
    .from("site_billing_links")
    .select("id, site_id, customer_id, work_title_id, destination_id, effective_from")
    .eq("site_id", siteId)
    .order("effective_from", { ascending: false });
  if (error) throw new Error(`請求先の取得に失敗しました: ${error.message}`);
  if (!links || links.length === 0) return { label: null, count: 0 };

  const cur = effectiveLink(links as LinkRaw[], today);
  if (!cur.work_title_id && !cur.destination_id) return { label: NO_TITLE_LABEL, count: links.length };

  let destinationId = cur.destination_id;
  let title: string | null = null;
  if (cur.work_title_id) {
    const { data, error: tError } = await supabase
      .from("work_titles")
      .select("name, destination_id")
      .eq("id", cur.work_title_id)
      .maybeSingle();
    if (tError) throw new Error(`工事件名の取得に失敗しました: ${tError.message}`);
    title = data?.name ?? null;
    destinationId = data?.destination_id ?? null;
  }
  let dest: string | null = null;
  if (destinationId) {
    const { data: d, error: dError } = await supabase
      .from("billing_destinations")
      .select("office_name, contact_id")
      .eq("id", destinationId)
      .maybeSingle();
    if (dError) throw new Error(`請求先の取得に失敗しました: ${dError.message}`);
    dest = d?.office_name ?? null;
    if (d && !dest && d.contact_id) {
      const { data: c } = await supabase.from("customer_contacts").select("name").eq("id", d.contact_id).maybeSingle();
      dest = c?.name ?? null;
    }
  }
  return { label: [dest, title].filter(Boolean).join(" ＞ "), count: links.length };
}

function groupBy<T>(rows: T[], keyOf: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = keyOf(r);
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}
