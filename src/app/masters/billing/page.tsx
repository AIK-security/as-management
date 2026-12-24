// 請求先・工事件名（2026-12-24）。設計は docs/billing-hierarchy-design.md §6-4。
//
// 🔴 形は単価画面と同じ：左に取引先の一覧・右に開いた取引先の 請求先 → 工事件名 → 現場。
// 🔴 見られる範囲は単価と同じ（rates_view）。書き換えは billing_edit。最後の砦は RLS。
// 🔴 開いた取引先は URL（?c=）に持つ。
import Link from "next/link";
import { can, requirePermission } from "@/lib/auth";
import { formatBoardDate, groupByKana } from "@/lib/board-format";
import {
  getBillingPageData,
  type BillingCustomerDetail,
  type BillingDestinationView,
  type LinkedSite,
  type WorkTitleView,
} from "@/lib/billing";
import {
  BillingDeleteButton,
  DestinationForm,
  LinkRemoveButton,
  SiteRelinkForm,
  UnlinkedSites,
  WorkTitleForm,
} from "@/components/masters/BillingEdit";
import { KanaGroup } from "@/components/masters/KanaGroup";
import { FIELD } from "@/components/masters/FormBits";

const ACTION = "/masters/billing";

function href(q: string, c: string | undefined, onlyUnlinked: boolean) {
  const p = new URLSearchParams();
  if (onlyUnlinked) p.set("t", "unlinked");
  if (q) p.set("q", q);
  if (c) p.set("c", c);
  const s = p.toString();
  return s ? `${ACTION}?${s}` : ACTION;
}

/** 現場の行に渡すもの。editable が false なら見るだけ */
type Ctx = { d: BillingCustomerDetail; today: string; editable: boolean };

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; c?: string; t?: string }>;
}) {
  const { profile } = await requirePermission("rates_view");
  const editable = can(profile, "billing_edit");
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const onlyUnlinked = sp.t === "unlinked";
  const data = await getBillingPageData({ q, customerId: sp.c ?? null, onlyUnlinked });
  const openId = data.detail?.customer.id ?? null;
  const groups = groupByKana(data.customers, (c) => c.nameKana);

  return (
    <div className="flex min-h-0 flex-1 gap-3">
      {/* ── 左：取引先の一覧 ───────────────────────────── */}
      <section className="flex min-h-0 w-80 shrink-0 flex-col rounded-lg border border-slate-200 bg-white shadow-sm">
        <form action={ACTION} className="border-b border-slate-200 p-2">
          {onlyUnlinked && <input type="hidden" name="t" value="unlinked" />}
          <input name="q" defaultValue={q} placeholder="取引先・作業所・工事件名・現場で検索" className={FIELD} />
        </form>
        <div className="flex border-b border-slate-200 px-2 pt-1.5 text-[13px]">
          <TabLink label="取引先" on={!onlyUnlinked} to={href(q, openId ?? undefined, false)} />
          <TabLink label="工事件名なし" on={onlyUnlinked} to={href(q, undefined, true)} />
        </div>
        <div className="flex items-baseline justify-between border-b border-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-500">
          <span>取引先</span>
          <span>まだ付いていない現場</span>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {groups.map((g) => (
            <KanaGroup
              // 🔴 検索語・タブが変わったら作り直す（開閉を初期値に戻す）
              key={`${onlyUnlinked}|${q}|${g.label}`}
              label={g.label}
              count={g.items.length}
              initialOpen={!!q || g.items.some((c) => c.customerId === openId)}
            >
              {g.items.map((c) => {
                const active = c.customerId === openId;
                return (
                  <li key={c.customerId}>
                    <Link
                      href={href(q, c.customerId, onlyUnlinked)}
                      className={[
                        "block border-b border-l-2 border-b-slate-100 px-3 py-1.5 transition-all duration-150 ease-in-out",
                        active ? "border-l-indigo-600 bg-indigo-50" : "border-l-transparent hover:bg-slate-50",
                      ].join(" ")}
                    >
                      <div className="flex items-baseline gap-2 text-[13px]">
                        <span
                          className={`min-w-0 flex-1 truncate ${active ? "font-semibold text-indigo-700" : "text-slate-900"}`}
                        >
                          {c.name}
                        </span>
                        {c.titles > 0 && (
                          <span className="shrink-0 text-[11px] font-medium text-slate-400">件名 {c.titles}</span>
                        )}
                        <span className="w-7 shrink-0 text-right font-semibold tabular-nums text-amber-700">
                          {c.unlinked > 0 ? c.unlinked : ""}
                        </span>
                      </div>
                      {c.matched.length > 0 && (
                        <div className="truncate text-[11px] font-medium text-slate-500">{c.matched.join("、")}</div>
                      )}
                    </Link>
                  </li>
                );
              })}
            </KanaGroup>
          ))}
          {groups.length === 0 && (
            <li className="px-3 py-3 text-[13px] leading-snug text-slate-500">
              {q
                ? `「${q}」に当たるものはありません。`
                : onlyUnlinked
                  ? "工事件名の付いていない現場はありません。"
                  : "配置のある取引先はまだありません。"}
            </li>
          )}
        </ul>
        <div className="border-t border-slate-100 px-3 py-1.5 text-xs font-medium text-slate-500">
          {data.customers.length} 社{!q && !onlyUnlinked && "（配置の無い取引先は検索で出ます）"}
        </div>
      </section>

      {/* ── 右：開いた取引先の中身 ─────────────────────── */}
      <section className="min-h-0 flex-1 overflow-y-auto">
        {data.detail ? (
          // 🔴 取引先を替えたら作り直す（前の取引先で選んだチェックや書きかけを持ち越さない）
          <CustomerDetail key={openId} ctx={{ d: data.detail, today: data.today, editable }} />
        ) : (
          <div className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-6 text-[13px] text-slate-500">
            左の一覧から取引先を選んでください。
          </div>
        )}
      </section>
    </div>
  );
}

function TabLink({ label, on, to }: { label: string; on: boolean; to: string }) {
  return (
    <Link
      href={to}
      className={[
        "-mb-px border-b-2 px-3 py-1.5 font-medium transition-all duration-150 ease-in-out",
        on ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500 hover:text-slate-800",
      ].join(" ")}
    >
      {label}
    </Link>
  );
}

function Panel({ title, meta, children }: { title: string; meta?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
      <div className="mb-2 flex flex-wrap items-baseline gap-2">
        <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">{title}</h2>
        {meta && <span className="text-xs font-medium text-slate-500">{meta}</span>}
      </div>
      {children}
    </section>
  );
}

function CustomerDetail({ ctx }: { ctx: Ctx }) {
  const { d, editable } = ctx;
  const options = destOptions(d);
  const empty = d.destinations.length === 0 && d.looseTitles.length === 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-[18px] font-semibold tracking-tight text-slate-900">{d.customer.name}</h1>
        {editable && (
          <>
            <DestinationForm customer={d.customer} contacts={d.contacts} />
            <WorkTitleForm customerId={d.customer.id} destinations={options} />
          </>
        )}
      </div>

      {/* 🔴 付け忘れを拾うのがこの画面の仕事なので、まだ付いていない現場を上に置く */}
      {d.unlinked.length > 0 && (
        <Panel title="まだ付いていない現場" meta={`${d.unlinked.length} 現場`}>
          {editable ? (
            <UnlinkedSites customerId={d.customer.id} sites={d.unlinked} targets={d.targets} />
          ) : (
            <p className="text-[13px] leading-snug text-slate-700">{d.unlinked.map((s) => s.name).join("、")}</p>
          )}
        </Panel>
      )}

      {d.destinations.map((dest) => (
        <DestinationPanel key={dest.id} dest={dest} options={options} ctx={ctx} />
      ))}

      {d.looseTitles.length > 0 && (
        <Panel title="取引先へ直接" meta="請求先を分けない工事件名">
          <TitleList titles={d.looseTitles} options={options} ctx={ctx} />
        </Panel>
      )}

      {d.exempt.length > 0 && (
        <Panel title="工事件名は不要" meta="取引先へ直接請求する現場">
          <SiteList sites={d.exempt} ctx={ctx} />
        </Panel>
      )}

      {empty && d.exempt.length === 0 && (
        <p className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-4 text-[13px] text-slate-500">
          請求先・工事件名はまだありません。
        </p>
      )}
    </div>
  );
}

function destOptions(d: BillingCustomerDetail) {
  return d.destinations
    .filter((x) => x.status === "active")
    .map((x) => ({ id: x.id, label: x.label }));
}

function DestinationPanel({
  dest,
  options,
  ctx,
}: {
  dest: BillingDestinationView;
  options: { id: string; label: string }[];
  ctx: Ctx;
}) {
  const { d, editable } = ctx;
  const c = d.customer;
  // 請求先に値があればそれ、無ければ取引先の値。どちらも無い項目は出さない
  const closing = dest.closing_day ?? c.closing_day;
  const designated = dest.uses_designated_invoice ?? c.uses_designated_invoice;
  const facts: [string, string | null][] = [
    ["締日", closing == null ? null : closing === 31 ? "末日" : `${closing}日`],
    ["必着", dest.invoice_due_note ?? c.invoice_due_note],
    ["支払", dest.payment_note ?? c.payment_note],
    ["指定請求書", designated ? "あり" : null],
    ["送り方", dest.delivery_note],
    ["住所", dest.address],
    ["メモ", dest.note],
  ];
  const shown = facts.filter(([, v]) => v);

  return (
    <section
      className={`rounded-lg border border-slate-200 bg-white p-3 shadow-sm ${dest.status === "inactive" ? "opacity-60" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-[15px] font-semibold tracking-tight text-slate-900">
          {dest.label}
          {dest.status === "inactive" && <span className="ml-1.5 text-xs font-medium text-slate-500">停止中</span>}
        </h2>
        {editable && (
          <>
            <WorkTitleForm customerId={c.id} destinations={options} defaultDestinationId={dest.id} />
            <DestinationForm customer={c} contacts={d.contacts} dest={dest} />
            <BillingDeleteButton kind="destination" id={dest.id} />
          </>
        )}
      </div>
      {shown.length > 0 && (
        <p className="mt-1 flex flex-wrap gap-x-4 text-[12px] leading-snug text-slate-600">
          {shown.map(([k, v]) => (
            <span key={k}>
              <span className="text-slate-400">{k}</span> {v}
            </span>
          ))}
        </p>
      )}
      <div className="mt-2 flex flex-col gap-2">
        <TitleList titles={dest.titles} options={options} ctx={ctx} />
        {dest.sites.length > 0 && (
          <div>
            <p className="mb-1 text-[12px] font-medium text-slate-500">工事件名なしで付いている現場</p>
            <SiteList sites={dest.sites} ctx={ctx} />
          </div>
        )}
        {dest.titles.length === 0 && dest.sites.length === 0 && (
          <p className="text-[13px] text-slate-500">工事件名も現場もまだ付いていません。</p>
        )}
      </div>
    </section>
  );
}

function TitleList({
  titles,
  options,
  ctx,
}: {
  titles: WorkTitleView[];
  options: { id: string; label: string }[];
  ctx: Ctx;
}) {
  return (
    <>
      {titles.map((t) => {
        // 停止中の請求先に付いた件名を直すとき、いまの請求先が選択肢から消えて別物に変わるのを防ぐ
        const own = ctx.d.destinations.find((x) => x.id === t.destination_id);
        const opts = own && !options.some((o) => o.id === own.id) ? [...options, { id: own.id, label: own.label }] : options;
        return (
          <div
            key={t.id}
            className={`rounded-md border border-slate-200 p-2 ${t.status === "inactive" ? "opacity-60" : ""}`}
          >
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <h3 className="mr-auto text-[14px] font-semibold text-slate-900">
                {t.name}
                {t.status === "inactive" && <span className="ml-1.5 text-xs font-medium text-slate-500">停止中</span>}
                {t.note && <span className="ml-2 text-[12px] font-normal text-slate-500">{t.note}</span>}
              </h3>
              {ctx.editable && (
                <>
                  <WorkTitleForm customerId={ctx.d.customer.id} destinations={opts} title={t} />
                  <BillingDeleteButton kind="title" id={t.id} />
                </>
              )}
            </div>
            {t.sites.length > 0 ? (
              <SiteList sites={t.sites} ctx={ctx} />
            ) : (
              <p className="text-[12px] text-slate-500">いま付いている現場はありません。</p>
            )}
          </div>
        );
      })}
    </>
  );
}

/** 付いている現場。押すと推移と［変える］が開く */
function SiteList({ sites, ctx }: { sites: LinkedSite[]; ctx: Ctx }) {
  return (
    <div className="flex flex-col gap-1">
      {sites.map((s) => {
        const upcoming = s.history.filter((h) => h.upcoming);
        return (
          <details key={s.siteId} className="rounded-md border border-slate-200">
            <summary className="cursor-pointer px-2 py-1.5 text-[13px] text-slate-900 transition-all duration-150 ease-in-out hover:bg-slate-50">
              {s.name}
              {s.inactive && <span className="ml-1 text-xs text-slate-400">（停止中）</span>}
              {upcoming.map((h) => (
                <span key={h.id} className="ml-2 text-[12px] text-amber-700">
                  {formatBoardDate(h.effectiveFrom)} から「{h.label}」
                </span>
              ))}
              {s.gapFrom && (
                <span className="ml-2 text-[12px] text-amber-700">
                  {formatBoardDate(s.gapFrom)} からの配置に、まだ付いていない期間があります
                </span>
              )}
            </summary>
            <div className="flex flex-col gap-2 border-t border-slate-100 p-2">
              <ul className="text-[13px] text-slate-700">
                {s.history.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center gap-2 border-b border-slate-100 py-1">
                    <span className="tabular-nums text-slate-500">{formatBoardDate(h.effectiveFrom)} の稼働分から</span>
                    <span className={h.current ? "font-semibold text-slate-900" : ""}>{h.label}</span>
                    {h.current && s.history.length > 1 && (
                      <span className="rounded bg-emerald-50 px-1.5 text-[11px] font-medium text-emerald-700">今</span>
                    )}
                    {ctx.editable && (
                      <span className="ml-auto">
                        <LinkRemoveButton id={h.id} />
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {ctx.editable && (
                <SiteRelinkForm
                  customerId={ctx.d.customer.id}
                  siteId={s.siteId}
                  targets={ctx.d.targets}
                  today={ctx.today}
                />
              )}
            </div>
          </details>
        );
      })}
    </div>
  );
}
