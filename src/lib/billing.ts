// 請求先・工事件名と、現場の紐づけ（2026-12-24・12-25 に1現場へ複数へ変更）。設計は docs/billing-hierarchy-design.md。
//
// 🔴 1つの現場は複数の工事件名に紐づく。どれで請求するかはここでは決めない
//   （請求画面で選び、実績1件ごとに記録する。§7）。
//
// 🔴 埋め込み（join）を使わず、表ごとに読んで手元で組み立てる。
//   複合外部キーが多く、埋め込みは「どの関係か決められない」で落ちやすい（postgrest-ambiguous-embed）。
//   どの表も数百行。1,000行で黙って切れるので fetchAll を通す。
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/fetch-all";
import { compareByKana, todayInJst } from "@/lib/board-format";
import { isNewCustomer } from "@/lib/new-customer";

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
type LinkRaw = { id: string; site_id: string; customer_id: string; work_title_id: string };
type SiteRaw = { id: string; name: string; customer_id: string | null; status: string };
type SpanRaw = { site_id: string; first_work_date: string; last_work_date: string };

/** 左の一覧の1行 */
export type BillingCustomerSummary = {
  customerId: string;
  name: string;
  nameKana: string | null;
  /** 工事件名の数 */
  titles: number;
  /** 工事件名に1つも紐づいていない現場の数 */
  unlinked: number;
  /** 検索語が現場・作業所・工事件名に当たったとき、その名前 */
  matched: string[];
};

/** 工事件名に紐づいた現場 */
export type LinkedSite = {
  linkId: string;
  siteId: string;
  name: string;
  inactive: boolean;
  /** ほかに紐づいている工事件名 */
  otherTitles: string[];
};

/** ［現場を追加］に出す現場。titles が空＝まだ紐づいていない */
export type PickableSite = {
  siteId: string;
  name: string;
  inactive: boolean;
  lastWorkDate: string | null;
  titles: { id: string; label: string }[];
};

export type WorkTitleView = TitleRaw & { sites: LinkedSite[] };

export type BillingDestinationView = DestinationRaw & {
  /** 画面に出す名前（作業所名と担当者名） */
  label: string;
  contactName: string | null;
  titles: WorkTitleView[];
};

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
  /** この取引先の現場。まだ紐づいていないものが先 */
  sites: PickableSite[];
  /** 工事件名に1つも紐づいていない現場の数（左の一覧の数と同じ数え方） */
  unlinkedCount: number;
  contacts: { id: string; label: string }[];
};

export type BillingPageData = {
  today: string;
  customers: BillingCustomerSummary[];
  detail: BillingCustomerDetail | null;
};

function destinationLabel(d: DestinationRaw, contactName: string | null): string {
  if (d.office_name && contactName) return `${d.office_name}（${contactName}）`;
  return d.office_name ?? contactName ?? "（名前なし）";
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
    fetchAll<{ id: string; name: string; name_kana: string | null; created_at: string }>((from, to) =>
      supabase.from("customers").select("id, name, name_kana, created_at").order("id").range(from, to),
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
        .select("id, site_id, customer_id, work_title_id")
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

  // 紐づけが要るのに、まだ1つも無い現場。止めた現場でも配置があれば請求は要る
  const isUnlinked = (s: SiteRaw) => !linkedSiteIds.has(s.id) && (span.has(s.id) || s.status === "active");

  // ── 左の一覧 ─────────────────────────────────────────
  // 🔴 ふだんは「配置か、動いている現場がある」か「請求先・工事件名がある」取引先と、新しく登録した取引先だけ。取引先マスタは昔の会社も入って約600社ある。
  //   検索したときは全部から探す
  const q = params.q.trim();
  const customers: BillingCustomerSummary[] = [];
  for (const c of custRes.data) {
    const sites = sitesBy.get(c.id) ?? [];
    const dests = destsBy.get(c.id) ?? [];
    const titles = titlesBy.get(c.id) ?? [];
    const unlinked = sites.filter(isUnlinked).length;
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
    } else if (
      dests.length === 0 &&
      titles.length === 0 &&
      unlinked === 0 &&
      !sites.some((s) => span.has(s.id)) &&
      !isNewCustomer(c.created_at)
    ) {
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
      .select("id, name, department, site_id, tel, mobile")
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

  const links = linkRes.data.filter((l) => l.customer_id === openId);
  const linksBySite = groupBy(links, (l) => l.site_id);
  const linksByTitle = groupBy(links, (l) => l.work_title_id);
  const siteById = new Map(sites.map((s) => [s.id, s]));
  const titlesOf = (siteId: string) =>
    (linksBySite.get(siteId) ?? []).flatMap((l) => {
      const t = titleById.get(l.work_title_id);
      return t ? [{ id: t.id, label: titleLabel(t) }] : [];
    });

  const pickable: PickableSite[] = sites
    .filter((s) => linksBySite.has(s.id) || isUnlinked(s))
    .map((s) => ({
      siteId: s.id,
      name: s.name,
      inactive: s.status === "inactive",
      lastWorkDate: span.get(s.id)?.last_work_date ?? null,
      titles: titlesOf(s.id),
    }))
    // まだ紐づいていない現場を先に。その中では配置のある現場を先に（並べ替えは安定なので名前順は残る）
    .sort(
      (a, b) =>
        Number(a.titles.length > 0) - Number(b.titles.length > 0) || Number(!a.lastWorkDate) - Number(!b.lastWorkDate),
    );

  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "ja");
  const activeFirst = (a: { status: string }, b: { status: string }) => a.status.localeCompare(b.status);
  const toTitle = (t: TitleRaw): WorkTitleView => ({
    ...t,
    sites: (linksByTitle.get(t.id) ?? [])
      .flatMap((l) => {
        const s = siteById.get(l.site_id);
        if (!s) return [];
        return [
          {
            linkId: l.id,
            siteId: s.id,
            name: s.name,
            inactive: s.status === "inactive",
            otherTitles: titlesOf(s.id)
              .filter((x) => x.id !== t.id)
              .map((x) => x.label),
          },
        ];
      })
      .sort(byName),
  });

  const destinations: BillingDestinationView[] = dests
    .map((d) => ({
      ...d,
      label: destLabel.get(d.id)!,
      contactName: d.contact_id ? (contactName.get(d.contact_id) ?? null) : null,
      titles: titles
        .filter((t) => t.destination_id === d.id)
        .map(toTitle)
        .sort((a, b) => activeFirst(a, b) || byName(a, b)),
    }))
    .sort((a, b) => activeFirst(a, b) || a.label.localeCompare(b.label, "ja"));
  const looseTitles = titles
    .filter((t) => !t.destination_id)
    .map(toTitle)
    .sort((a, b) => activeFirst(a, b) || byName(a, b));

  return {
    today,
    customers,
    detail: {
      customer: custOne.data as BillingCustomerDetail["customer"],
      destinations,
      looseTitles,
      sites: pickable,
      unlinkedCount: sites.filter(isUnlinked).length,
      contacts: contactOptions(contacts, new Map(siteRes.data.map((s) => [s.id, s.name]))),
    },
  };
}

/** 担当者の選択肢。部署と担当現場を添え、それでも同じ見た目なら電話番号で見分ける */
function contactOptions(
  rows: {
    id: string;
    name: string;
    department: string | null;
    site_id: string | null;
    tel: string | null;
    mobile: string | null;
  }[],
  siteName: Map<string, string>,
): BillingCustomerDetail["contacts"] {
  const withLabel = rows.map((c) => {
    const extra = [c.department, c.site_id ? siteName.get(c.site_id) : null].filter(Boolean).join("・");
    return { id: c.id, label: extra ? `${c.name}（${extra}）` : c.name, tel: c.mobile ?? c.tel };
  });
  return withLabel.map((c) => ({
    id: c.id,
    label: c.tel && withLabel.filter((x) => x.label === c.label).length > 1 ? `${c.label} ${c.tel}` : c.label,
  }));
}

/** 現場マスタに出す「紐づいている工事件名」。count は紐づけの件数（取引先を変えると外れる数） */
export async function getSiteBilling(siteId: string): Promise<{ label: string | null; count: number }> {
  const supabase = await createClient();
  const { data: links, error } = await supabase
    .from("site_billing_links")
    .select("work_title_id")
    .eq("site_id", siteId);
  if (error) throw new Error(`工事件名の取得に失敗しました: ${error.message}`);
  if (!links || links.length === 0) return { label: null, count: 0 };

  const { data: titles, error: tError } = await supabase
    .from("work_titles")
    .select("name, destination_id")
    .in(
      "id",
      links.map((l) => l.work_title_id),
    )
    .order("name");
  if (tError) throw new Error(`工事件名の取得に失敗しました: ${tError.message}`);

  const destIds = [...new Set((titles ?? []).flatMap((t) => (t.destination_id ? [t.destination_id as string] : [])))];
  const destName = new Map<string, string>();
  if (destIds.length > 0) {
    const { data: dests, error: dError } = await supabase
      .from("billing_destinations")
      .select("id, office_name, contact_id")
      .in("id", destIds);
    if (dError) throw new Error(`請求先の取得に失敗しました: ${dError.message}`);
    const contactIds = (dests ?? []).flatMap((d) => (!d.office_name && d.contact_id ? [d.contact_id as string] : []));
    const contactName = new Map<string, string>();
    if (contactIds.length > 0) {
      const { data: cs, error: cError } = await supabase
        .from("customer_contacts")
        .select("id, name")
        .in("id", contactIds);
      if (cError) throw new Error(`担当者の取得に失敗しました: ${cError.message}`);
      for (const c of cs ?? []) contactName.set(c.id, c.name);
    }
    for (const d of dests ?? []) destName.set(d.id, d.office_name ?? contactName.get(d.contact_id) ?? "");
  }
  return {
    label: (titles ?? [])
      .map((t) => [t.destination_id ? destName.get(t.destination_id) : null, t.name].filter(Boolean).join(" ＞ "))
      .join("、"),
    count: links.length,
  };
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
