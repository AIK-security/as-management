// 取引先単価（閲覧・2026-12-11）。設計は docs/unit-price-design.md §3。
//
// 🔴 形は案A（柴山・12/11）：左に取引先の一覧・右に開いた取引先の中身。
//   今の Excel（単価まとめ一覧表）を見る感覚に近く、押して次々に見比べられる。
//   検索は取引先名・フリガナ・例外のある現場名にかける。
//
// 🔴 見られるのは事務・管制・管理者（can_view_rates・12/11 柴山）。書き換えは事務・管理者（次の段）。
//   画面の関門は requirePermission()。最後の砦は RLS（単価の表は can_view_rates() で閉じている）。
//
// 🔴 開いた取引先は URL（?c=）に持つ。サーバだけで描けて、リンクを渡せば同じ画面が開く。
import Link from "next/link";
import { can, requirePermission } from "@/lib/auth";
import { formatBoardDate, groupByKana } from "@/lib/board-format";
import {
  getRatesPageData,
  knownStart,
  type RateAssignmentView,
  type RateCard,
  type RateChange,
  type RateCustomerDetail,
  type RateCardOption,
  type RateCustomerSummary,
  type UnratedCustomer,
  type UnratedView,
} from "@/lib/rates";
import { RateCardGrid, yen } from "@/components/masters/RateCardGrid";
import { RateAssignForm, RateAssignmentDeleteButton, RateExemptionControl } from "@/components/masters/RateEditBits";
import { RateEditButton } from "@/components/masters/RateEditDialog";
import { KanaGroup } from "@/components/masters/KanaGroup";
import { BillingInfo, ContactsTable, ExtraChargesTable } from "@/components/masters/RateExtrasEdit";

/** 書き換えられる人（事務・管理者）にだけ渡すもの。null なら見るだけ */
type EditCtx = { cards: RateCardOption[]; today: string; exemptions: Record<string, string | null> } | null;

const ACTION = "/masters/rates";

/**
 * 🔴 表には縦線を全部の列の間に入れ、外枠で囲む（12/11 柴山「縦の罫線が無いところがあって見づらい」）。
 *   金額を列で追って読む画面なので、共通デザインルールの「横線だけ」の例外にする
 */
const TABLE_BOX = "overflow-x-auto rounded-md border border-slate-200";
const TABLE = "w-full border-collapse text-[13px] leading-snug [&_td]:border-l [&_th]:border-l [&_td:first-child]:border-l-0 [&_th:first-child]:border-l-0 [&_td]:border-slate-200 [&_th]:border-slate-200";

const FIELD =
  "h-9 w-full rounded-md border border-slate-300 px-2 text-[14px] text-slate-900 transition-all duration-150 ease-in-out focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20";

/** 左の一覧のタブ。rated＝単価あり（既定）／none＝単価なし（書き換えられる人だけ・2026-12-18） */
type Tab = "rated" | "none";

function href(q: string, c?: string, tab: Tab = "rated", view: UnratedView = "worked") {
  const p = new URLSearchParams();
  if (tab === "none") p.set("t", "none");
  if (tab === "none" && view !== "worked") p.set("v", view);
  if (q) p.set("q", q);
  if (c) p.set("c", c);
  const s = p.toString();
  return s ? `${ACTION}?${s}` : ACTION;
}

/** 2026-04-01 → 2026/04/01 (水)。🔴 推移は年をまたぐので年まで出す */
function dateLabel(d: string) {
  return formatBoardDate(d);
}

export default async function RatesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; c?: string; t?: string; v?: string }>;
}) {
  const { profile } = await requirePermission("rates_view");
  const editable = can(profile, "rates_edit");
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  // 🔴 ［単価なし］は書き換えられる人（事務・管理者）だけ（12/18 柴山）。管制は付けられないので見ても使い道がない
  const tab: Tab = editable && sp.t === "none" ? "none" : "rated";
  const view: UnratedView = tab === "none" && (sp.v === "all" || sp.v === "exempt") ? sp.v : "worked";
  const data = await getRatesPageData({
    q,
    customerId: sp.c ?? null,
    editable,
    openFirst: tab === "rated",
    unratedView: view,
  });
  const openId = data.detail?.customer.id ?? null;
  const edit: EditCtx = data.edit
    ? { cards: data.edit.cardOptions, today: data.today, exemptions: data.edit.exemptions }
    : null;
  const unrated = data.edit?.unrated ?? [];

  // 🔴 あかさたなで区切り、既定は全部閉じる（12/18 柴山）。開いている取引先の行と、検索に当たった行だけ開いて出す
  const ratedGroups = groupByKana(data.customers, (c) => c.nameKana);
  const unratedGroups = groupByKana(unrated, (c) => c.nameKana);
  const groups = tab === "rated" ? ratedGroups : unratedGroups;

  return (
    <div className="flex min-h-0 flex-1 gap-3">
      {/* ── 左：取引先の一覧 ───────────────────────────── */}
      <section className="flex min-h-0 w-80 shrink-0 flex-col rounded-lg border border-slate-200 bg-white shadow-sm">
        <div className="flex gap-2 border-b border-slate-200 p-2">
          <form action={ACTION} className="min-w-0 flex-1">
            {tab === "none" && <input type="hidden" name="t" value="none" />}
            {view !== "worked" && <input type="hidden" name="v" value={view} />}
            <input name="q" defaultValue={q} placeholder="取引先名・現場名で検索" className={FIELD} />
          </form>
          {/* 🔴 12/16 柴山「ボタンが小さすぎる」→ 下の小さなリンクから、検索の横のボタンへ */}
          <Link
            href="/masters/rates/cards"
            className="flex h-9 shrink-0 items-center rounded-md border border-slate-300 bg-white px-3 text-[13px] font-medium text-slate-700 transition-all duration-150 ease-in-out hover:bg-slate-100"
          >
            単価表の一覧
          </Link>
        </div>
        {editable && (
          <div className="flex border-b border-slate-200 px-2 pt-1.5 text-[13px]">
            <TabLink label="単価あり" count={data.customers.length} on={tab === "rated"} to={href(q, undefined, "rated")} />
            <TabLink label="単価なし" count={unrated.length} on={tab === "none"} to={href(q, undefined, "none")} />
          </div>
        )}
        {tab === "rated" ? (
          <div className="flex items-baseline justify-between border-b border-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-500">
            <span>取引先</span>
            <span>
              今の単価<span className="ml-3">例外</span>
            </span>
          </div>
        ) : (
          <div className="border-b border-slate-100 px-3 py-1.5 text-xs font-medium leading-snug text-slate-500">
            <p>
              {view === "worked" && "単価がまだ1件も無い取引先のうち、配置があるものと、新しく登録したもの。"}
              {view === "all" && "単価がまだ1件も無い取引先（配置の無い取引先も含む）。"}
              {view === "exempt" && "単価不要にした取引先。開いて［解除］で一覧に戻せます。"}
              {view !== "exempt" && "押すと右に開き、［単価を付ける］で付けられます。"}
            </p>
            <div className="mt-1 flex flex-col items-start gap-0.5">
              {view !== "worked" && <ViewLink to={href(q, openId ?? undefined, "none", "worked")} label="元の一覧に戻る" />}
              {view === "worked" && data.edit!.unratedHidden > 0 && (
                <ViewLink
                  to={href(q, openId ?? undefined, "none", "all")}
                  label={`配置の無い取引先も出す（ほか ${data.edit!.unratedHidden} 社）`}
                />
              )}
              {view !== "exempt" && data.edit!.exemptedCount > 0 && (
                <ViewLink
                  to={href(q, openId ?? undefined, "none", "exempt")}
                  label={`単価不要の取引先（${data.edit!.exemptedCount} 社）`}
                />
              )}
            </div>
          </div>
        )}
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {groups.map((g) => (
            <KanaGroup
              // 🔴 検索語・タブが変わったら作り直す（開閉を初期値に戻す）
              key={`${tab}|${view}|${q}|${g.label}`}
              label={g.label}
              count={g.items.length}
              initialOpen={!!q || g.items.some((c) => c.customerId === openId)}
            >
              {tab === "rated"
                ? (g.items as RateCustomerSummary[]).map((c) => (
                    <CustomerItem key={c.customerId} c={c} q={q} active={c.customerId === openId} />
                  ))
                : (g.items as UnratedCustomer[]).map((c) => (
                    <UnratedItem key={c.customerId} c={c} q={q} view={view} active={c.customerId === openId} />
                  ))}
            </KanaGroup>
          ))}
          {groups.length === 0 && (
            <li className="px-3 py-3 text-[13px] leading-snug text-slate-500">
              {tab === "none"
                ? q
                  ? `「${q}」に当たる単価なしの取引先はありません。`
                  : view === "exempt"
                    ? "単価不要にした取引先はありません。"
                    : view === "all"
                      ? "単価の無い取引先はありません。"
                      : "配置があって単価の無い取引先はありません。"
                : data.empty
                  ? "単価がまだ1件も入っていません（移し替えの前です）。"
                  : `「${q}」に当たる取引先・現場がありません。`}
            </li>
          )}
        </ul>
        {/* 🔴 横に並べない（12/29 柴山「小さいし改行も雑」）。幅が狭く、文とリンクの両方が途中で折れるため */}
        <div className="flex flex-col gap-2 border-t border-slate-200 p-2">
          <p className="flex items-baseline justify-between whitespace-nowrap px-1 text-[13px] text-slate-600">
            <span className="font-semibold tabular-nums text-slate-900">
              {tab === "rated" ? data.customers.length : unrated.length} 社
            </span>
            <span className="tabular-nums">{dateLabel(data.today)} 時点</span>
          </p>
          <Link
            href="/masters/rates/print"
            className="flex h-9 items-center justify-center whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 text-[13px] font-medium text-slate-700 transition-all duration-150 ease-in-out hover:bg-slate-100"
          >
            一覧を印刷・Excel
          </Link>
        </div>
      </section>

      {/* ── 右：開いた取引先の中身 ─────────────────────── */}
      <section className="min-h-0 flex-1 overflow-y-auto">
        {data.detail ? (
          <CustomerDetail d={data.detail} edit={edit} />
        ) : (
          <div className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-6 text-[13px] text-slate-500">
            左の一覧から取引先を選んでください。
          </div>
        )}
      </section>
    </div>
  );
}

function TabLink({ label, count, on, to }: { label: string; count: number; on: boolean; to: string }) {
  return (
    <Link
      href={to}
      className={[
        "-mb-px border-b-2 px-3 py-1.5 font-medium transition-all duration-150 ease-in-out",
        on ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500 hover:text-slate-800",
      ].join(" ")}
    >
      {label}
      <span className="ml-1 text-xs tabular-nums text-slate-400">{count}</span>
    </Link>
  );
}

function ViewLink({ to, label }: { to: string; label: string }) {
  return (
    <Link href={to} className="text-indigo-600 transition-all duration-150 ease-in-out hover:text-indigo-800 hover:underline">
      {label}
    </Link>
  );
}

function UnratedItem({
  c,
  q,
  view,
  active,
}: {
  c: UnratedCustomer;
  q: string;
  view: UnratedView;
  active: boolean;
}) {
  return (
    <li>
      <Link
        href={href(q, c.customerId, "none", view)}
        className={[
          "flex items-baseline gap-2 border-b border-l-2 border-b-slate-100 px-3 py-1.5 text-[13px] transition-all duration-150 ease-in-out",
          active
            ? "border-l-indigo-600 bg-indigo-50 font-semibold text-indigo-700"
            : "border-l-transparent text-slate-900 hover:bg-slate-50",
        ].join(" ")}
      >
        <span className="min-w-0 flex-1 truncate">
          {c.name}
          {view === "exempt" && c.exemptNote && (
            <span className="ml-1.5 text-[11px] font-medium text-slate-400">{c.exemptNote}</span>
          )}
        </span>
        {/* 最後の配置日。付ける順の目安（最近まで現場がある取引先から） */}
        <span className="shrink-0 text-[11px] font-medium tabular-nums text-slate-500">
          {c.lastWorkDate ? `最終 ${c.lastWorkDate.replaceAll("-", "/")}` : ""}
        </span>
      </Link>
    </li>
  );
}

function CustomerItem({ c, q, active }: { c: RateCustomerSummary; q: string; active: boolean }) {
  return (
    <li>
      <Link
        href={href(q, c.customerId)}
        className={[
          "block border-b border-l-2 border-b-slate-100 px-3 py-1.5 transition-all duration-150 ease-in-out",
          active ? "border-l-indigo-600 bg-indigo-50" : "border-l-transparent hover:bg-slate-50",
        ].join(" ")}
      >
        <div className="flex items-baseline gap-2">
          <span className={`min-w-0 flex-1 truncate text-[13px] ${active ? "font-semibold text-indigo-700" : "text-slate-900"}`}>
            {c.name}
          </span>
          <span className="w-14 shrink-0 text-right font-mono text-[13px] font-semibold tabular-nums text-slate-800">
            {c.current?.headline != null ? yen(c.current.headline) : "—"}
          </span>
          <span className="w-7 shrink-0 text-right text-[12px] font-medium tabular-nums text-slate-500">
            {c.exceptionSites > 0 ? c.exceptionSites : ""}
          </span>
        </div>
        {c.matchedSites.length > 0 && (
          <div className="truncate text-[11px] font-medium text-slate-500">現場：{c.matchedSites.join("、")}</div>
        )}
      </Link>
    </li>
  );
}

function Panel({
  title,
  meta,
  action,
  children,
}: {
  title: string;
  meta?: React.ReactNode;
  /** 見出しの右に置く操作（書き換えられる人だけ） */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
      <div className="mb-2 flex flex-wrap items-baseline gap-2">
        <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">{title}</h2>
        {meta && <span className="text-xs font-medium text-slate-500">{meta}</span>}
        {action && <div className="ml-auto max-w-full">{action}</div>}
      </div>
      {children}
    </section>
  );
}

function CurrentCard({ d, h }: { d: RateCustomerDetail; h: RateAssignmentView }) {
  const card = d.cards[h.cardId];
  return (
    <>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3 text-[13px] text-slate-700">
        <span className="font-semibold text-slate-900">{h.cardName}</span>
        <span>{dateLabel(h.effectiveFrom)} の稼働分から</span>
        {h.note && <span className="text-slate-500">{h.note}</span>}
      </div>
      {card && <RateCardGrid card={card} />}
    </>
  );
}

function CustomerDetail({ d, edit }: { d: RateCustomerDetail; edit: EditCtx }) {
  const current = d.history.find((h) => h.current) ?? null;
  const upcoming = d.history.filter((h) => h.upcoming);
  const c = d.customer;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline gap-3">
        <h1 className="text-[18px] font-semibold tracking-tight text-slate-900">{c.name}</h1>
        {c.staff_code && <span className="text-xs font-medium text-slate-500">担当コード {c.staff_code}</span>}
        {(d.history.length > 0 || d.sites.length > 0) && (
          <Link
            href={`/masters/rates/print?c=${c.id}`}
            className="ml-auto rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[13px] font-medium text-slate-700 transition-all duration-150 ease-in-out hover:bg-slate-100"
          >
            単価表を印刷・Excel
          </Link>
        )}
      </div>

      {/* ① 今の単価（取引先全体） */}
      <Panel
        title="今の単価"
        meta="取引先全体"
        action={
          edit && (
            <div className="flex flex-wrap items-start justify-end gap-2">
              <RateAssignForm
                customerId={c.id}
                sites={d.siteOptions}
                cards={edit.cards}
                today={edit.today}
                label={d.history.length > 0 || d.sites.length > 0 ? undefined : "単価を付ける"}
              />
              {current && (
                <RateEditButton
                  place="取引先全体"
                  assignmentId={current.id}
                  card={d.cards[current.cardId]}
                  rowFrom={current.effectiveFrom}
                  rowNote={current.note}
                  today={edit.today}
                  keepByDefault
                  dates={d.history.map((h) => h.effectiveFrom)}
                />
              )}
            </div>
          )
        }
      >
        {current ? (
          <CurrentCard d={d} h={current} />
        ) : (
          <p className="text-[13px] text-slate-500">
            {d.sites.length > 0
              ? "取引先全体の単価はありません。下の現場ごとの単価を見てください。"
              : "今日の時点で効いている単価はありません。"}
          </p>
        )}
        {/* 🔴 単価が1件も無い取引先だけ。付けると［単価なし］から外れる（12/18） */}
        {edit && d.history.length === 0 && d.sites.length === 0 && (
          <div className="mt-2">
            <RateExemptionControl
              key={c.id}
              customerId={c.id}
              exemption={c.id in edit.exemptions ? { note: edit.exemptions[c.id] } : null}
            />
          </div>
        )}
        {upcoming.length > 0 && (
          <p className="mt-2 text-[13px] text-amber-700">
            {upcoming.map((u) => `${dateLabel(u.effectiveFrom)} から「${u.cardName}」に変わります`).join("／")}
          </p>
        )}
      </Panel>

      {/* ② 現場ごとの例外 */}
      {d.sites.length > 0 && (
        <Panel title="現場ごとの単価" meta={`${d.sites.length} 現場（この現場だけ取引先全体と違う）`}>
          <div className="flex flex-col gap-1.5">
            {d.sites.map((s) => {
              const cur = s.history.find((h) => h.current) ?? null;
              return (
                // 🔴 開いたときだけ格子を出す（フジタは30現場超。全部開くと縦に長すぎる）
                <details key={s.siteId} className="rounded-md border border-slate-200">
                  <summary className="flex cursor-pointer items-baseline gap-3 px-3 py-1.5 text-[13px] transition-all duration-150 ease-in-out hover:bg-slate-50">
                    <span className="min-w-0 flex-1 truncate font-medium text-slate-900">
                      {s.siteName}
                      {s.inactive && <span className="ml-1 text-xs font-medium text-slate-400">（終了）</span>}
                    </span>
                    <span className="text-slate-600">{cur ? cur.cardName : "今日の時点では無し"}</span>
                    <span className="w-14 text-right font-mono font-semibold tabular-nums text-slate-800">
                      {cur?.headline != null ? yen(cur.headline) : "—"}
                    </span>
                  </summary>
                  <div className="border-t border-slate-100 p-2">
                    {cur ? <CurrentCard d={d} h={cur} /> : null}
                    {edit && (
                      <div className="mt-2 flex flex-wrap items-start gap-2">
                        {cur && (
                          <RateEditButton
                            place={`現場：${s.siteName}`}
                            assignmentId={cur.id}
                            card={d.cards[cur.cardId]}
                            rowFrom={cur.effectiveFrom}
                            rowNote={cur.note}
                            today={edit.today}
                            keepByDefault
                            dates={s.history.map((h) => h.effectiveFrom)}
                          />
                        )}
                        <RateAssignForm
                          customerId={c.id}
                          sites={d.siteOptions}
                          cards={edit.cards}
                          today={edit.today}
                          defaultSiteId={s.siteId}
                        />
                      </div>
                    )}
                    <History rows={s.history} cards={d.cards} place={`現場：${s.siteName}`} edit={edit} />
                  </div>
                </details>
              );
            })}
          </div>
        </Panel>
      )}

      {/* ③ 推移（取引先全体） */}
      {d.history.length > 0 && (
        <Panel title="単価の推移" meta="取引先全体・新しい順">
          <History rows={d.history} cards={d.cards} place="取引先全体" edit={edit} />
        </Panel>
      )}

      {/* ④ 別途加算料金 */}
      <Panel title="別途加算料金">
        <ExtraChargesTable
          customerId={c.id}
          rows={d.extras}
          siteNames={d.siteNames}
          sites={d.siteOptions}
          editable={!!edit}
        />
      </Panel>

      {/* ⑤ 請求情報・担当者 */}
      <Panel title="請求情報">
        <BillingInfo customer={c} editable={!!edit} />
      </Panel>

      <Panel title="担当者">
        <ContactsTable
          customerId={c.id}
          rows={d.contacts}
          siteNames={d.siteNames}
          sites={d.siteOptions}
          editable={!!edit}
        />
      </Panel>
    </div>
  );
}

/** 推移の「変更内容」。多いときは3つまで出し、残りは畳む */
function Changes({ h }: { h: RateAssignmentView }) {
  const line = (c: RateChange) => (
    <li key={c.label}>
      {c.label}{" "}
      <span className="font-mono tabular-nums">
        {c.before === null ? "なし" : yen(c.before)} → {c.after === null ? "なし" : yen(c.after)}
      </span>
    </li>
  );
  const changes = h.changes ?? [];
  return (
    <>
      {!h.customized && <p className="text-slate-900">「{h.cardName}」を設定</p>}
      {h.changes === null && h.customized && <p className="text-slate-500">いちばん古い単価</p>}
      {h.changes?.length === 0 && <p className="text-slate-500">金額の変更なし</p>}
      <ul className="text-slate-700">{changes.slice(0, 3).map(line)}</ul>
      {changes.length > 3 && (
        <details>
          <summary className="cursor-pointer text-[12px] text-indigo-700 hover:underline">ほか {changes.length - 3} か所</summary>
          <ul className="text-slate-700">{changes.slice(3).map(line)}</ul>
        </details>
      )}
    </>
  );
}

function History({
  rows,
  cards,
  place,
  edit,
}: {
  rows: RateAssignmentView[];
  cards: Record<string, RateCard>;
  place: string;
  edit: EditCtx;
}) {
  return (
    <div className={`mt-2 ${TABLE_BOX}`}><table className={TABLE}>
      <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
        <tr>
          <th className="px-3 py-1.5 text-left">稼働日から</th>
          <th className="px-3 py-1.5 text-left">変更内容</th>
          <th className="px-3 py-1.5 text-right">日勤・平日</th>
          <th className="px-3 py-1.5 text-left">メモ</th>
          <th className="px-3 py-1.5 text-left">保存した日時・人</th>
          {edit && <th className="w-24 px-3 py-1.5" />}
        </tr>
      </thead>
      <tbody>
        {rows.map((h) => (
          <tr key={h.id} className="border-b border-slate-100 align-top last:border-b-0">
            <td className="whitespace-nowrap px-3 py-1.5 text-slate-700">
              {knownStart(h.effectiveFrom) ? dateLabel(h.effectiveFrom) : "開始日不明"}
              {h.current && (
                <span className="ml-1.5 rounded bg-indigo-50 px-1 text-[11px] font-semibold text-indigo-700">今</span>
              )}
              {h.upcoming && (
                <span className="ml-1.5 rounded bg-amber-50 px-1 text-[11px] font-semibold text-amber-700">予定</span>
              )}
            </td>
            <td className="px-3 py-1.5">
              <Changes h={h} />
            </td>
            <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums text-slate-900">
              {h.headline != null ? yen(h.headline) : "—"}
            </td>
            <td className="px-3 py-1.5 text-slate-600">{h.note}</td>
            <td className="whitespace-nowrap px-3 py-1.5 text-[12px] text-slate-500">
              {savedAt(h.changedAt)}
              {h.changedBy && <span className="ml-1.5 text-slate-700">{h.changedBy}</span>}
            </td>
            {edit && (
              <td className="whitespace-nowrap px-3 py-1.5 text-right">
                <span className="inline-flex gap-1">
                  {cards[h.cardId] && (
                    <RateEditButton
                      small
                      place={place}
                      assignmentId={h.id}
                      card={cards[h.cardId]}
                      rowFrom={h.effectiveFrom}
                      rowNote={h.note}
                      today={edit.today}
                      keepByDefault={false}
                      dates={rows.map((r) => r.effectiveFrom)}
                    />
                  )}
                  <RateAssignmentDeleteButton id={h.id} />
                </span>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

/** 2026/12/31 14:20（日本時間） */
function savedAt(iso: string): string {
  return new Date(iso).toLocaleString("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
