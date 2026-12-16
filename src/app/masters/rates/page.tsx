// 取引先単価（閲覧・2026-12-11）。設計は docs/unit-price-design.md §3。
//
// 🔴 形は案A（柴山・12/11）：左に取引先の一覧・右に開いた取引先の中身。
//   今の Excel（単価まとめ一覧表）を見る感覚に近く、押して次々に見比べられる。
//   検索は取引先名・フリガナ・例外のある現場名にかける。
//
// 🔴 見られるのは事務・管制・管理者（can_view_rates・12/11 柴山）。書き換えは事務・管理者（次の段）。
//   画面の関門は requireStaff()。最後の砦は RLS（単価の表は can_view_rates() で閉じている）。
//
// 🔴 開いた取引先は URL（?c=）に持つ。サーバだけで描けて、リンクを渡せば同じ画面が開く。
import Link from "next/link";
import { canEditRates, requireStaff } from "@/lib/auth";
import { formatBoardDate } from "@/lib/board-format";
import {
  getRatesPageData,
  type RateAssignmentView,
  type RateCustomerDetail,
  type RateCardOption,
  type RateCustomerSummary,
} from "@/lib/rates";
import { RateCardGrid, yen } from "@/components/masters/RateCardGrid";
import { RateAssignForm, RateAssignmentDeleteButton, RateCustomerOpener } from "@/components/masters/RateEditBits";

/** 書き換えられる人（事務・管理者）にだけ渡すもの。null なら見るだけ */
type EditCtx = { cards: RateCardOption[]; today: string } | null;

const ACTION = "/masters/rates";

/**
 * 🔴 表には縦線を全部の列の間に入れ、外枠で囲む（12/11 柴山「縦の罫線が無いところがあって見づらい」）。
 *   金額を列で追って読む画面なので、共通デザインルールの「横線だけ」の例外にする
 */
const TABLE_BOX = "overflow-x-auto rounded-md border border-slate-200";
const TABLE = "w-full border-collapse text-[13px] leading-snug [&_td]:border-l [&_th]:border-l [&_td:first-child]:border-l-0 [&_th:first-child]:border-l-0 [&_td]:border-slate-200 [&_th]:border-slate-200";

const FIELD =
  "h-9 w-full rounded-md border border-slate-300 px-2 text-[14px] text-slate-900 transition-all duration-150 ease-in-out focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20";

function href(q: string, c?: string) {
  const p = new URLSearchParams();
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
  searchParams: Promise<{ q?: string; c?: string }>;
}) {
  const { profile } = await requireStaff();
  const editable = canEditRates(profile);
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const data = await getRatesPageData({ q, customerId: sp.c ?? null, editable });
  const openId = data.detail?.customer.id ?? null;
  const edit: EditCtx = data.edit ? { cards: data.edit.cardOptions, today: data.today } : null;

  return (
    <div className="flex min-h-0 flex-1 gap-3">
      {/* ── 左：取引先の一覧 ───────────────────────────── */}
      <section className="flex min-h-0 w-80 shrink-0 flex-col rounded-lg border border-slate-200 bg-white shadow-sm">
        <div className="flex gap-2 border-b border-slate-200 p-2">
          <form action={ACTION} className="min-w-0 flex-1">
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
        {data.edit && <RateCustomerOpener customers={data.edit.customerPicks} q={q} />}
        <div className="flex items-baseline justify-between border-b border-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-500">
          <span>取引先</span>
          <span>
            今の単価<span className="ml-3">例外</span>
          </span>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {data.customers.map((c) => (
            <CustomerItem key={c.customerId} c={c} q={q} active={c.customerId === openId} />
          ))}
          {data.customers.length === 0 && (
            <li className="px-3 py-3 text-[13px] leading-snug text-slate-500">
              {data.empty
                ? "単価がまだ1件も入っていません（移し替えの前です）。"
                : `「${q}」に当たる取引先・現場がありません。`}
            </li>
          )}
        </ul>
        <div className="border-t border-slate-100 px-3 py-1.5 text-xs font-medium text-slate-500">
          {data.customers.length} 社 ・ 今日 {dateLabel(data.today)} の時点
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
      </div>

      {/* ① 今の単価（取引先全体） */}
      <Panel
        title="今の単価"
        meta="取引先全体"
        action={
          edit && (
            <RateAssignForm customerId={c.id} sites={d.siteOptions} cards={edit.cards} today={edit.today} />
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
                      <div className="mt-2">
                        <RateAssignForm
                          customerId={c.id}
                          sites={d.siteOptions}
                          cards={edit.cards}
                          today={edit.today}
                          defaultSiteId={s.siteId}
                          label="この現場の単価を変える"
                        />
                      </div>
                    )}
                    <History rows={s.history} editable={!!edit} />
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
          <History rows={d.history} editable={!!edit} />
        </Panel>
      )}

      {/* ④ 別途加算料金 */}
      <Panel title="別途加算料金">
        {d.extras.length === 0 ? (
          <p className="text-[13px] text-slate-500">ありません。</p>
        ) : (
          <div className={TABLE_BOX}><table className={TABLE}>
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-3 py-1.5 text-left">名前</th>
                <th className="px-3 py-1.5 text-left">現場</th>
                <th className="px-3 py-1.5 text-right">金額</th>
                <th className="px-3 py-1.5 text-left">備考</th>
              </tr>
            </thead>
            <tbody>
              {d.extras.map((x) => (
                <tr key={x.id} className="border-b border-slate-100 last:border-b-0">
                  <td className="px-3 py-1.5 text-slate-900">{x.name}</td>
                  <td className="px-3 py-1.5 text-slate-600">{x.site_id ? (d.siteNames[x.site_id] ?? "") : "全体"}</td>
                  <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                    {x.amount != null ? yen(x.amount) : "—"}
                    {x.unit && <span className="ml-1 text-xs font-medium text-slate-500">円/{x.unit}</span>}
                  </td>
                  <td className="px-3 py-1.5 text-slate-600">{x.note}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Panel>

      {/* ⑤ 請求情報・担当者 */}
      <Panel title="請求情報">
        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-[13px] leading-snug">
          <Info label="請求名" value={c.billing_name} />
          <Info label="登録番号" value={c.invoice_registration_no} />
          <Info label="請求先の住所" value={c.bill_to_address} />
          <Info label="締日" value={c.closing_day == null ? null : c.closing_day === 31 ? "末日" : `${c.closing_day}日`} />
          <Info label="必着日" value={c.invoice_due_note} />
          <Info label="支払日" value={c.payment_note} />
          <Info label="指定請求書" value={c.uses_designated_invoice ? "あり" : "なし"} />
          <Info label="備考" value={c.billing_note} />
        </dl>
      </Panel>

      <Panel title="担当者">
        {d.contacts.length === 0 ? (
          <p className="text-[13px] text-slate-500">登録されていません。</p>
        ) : (
          <div className={TABLE_BOX}><table className={TABLE}>
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-3 py-1.5 text-left">氏名</th>
                <th className="px-3 py-1.5 text-left">部署・現場</th>
                <th className="px-3 py-1.5 text-left">TEL</th>
                <th className="px-3 py-1.5 text-left">携帯</th>
                <th className="px-3 py-1.5 text-left">E-mail</th>
              </tr>
            </thead>
            <tbody>
              {d.contacts.map((p) => (
                <tr key={p.id} className="border-b border-slate-100 last:border-b-0">
                  <td className="px-3 py-1.5 text-slate-900">{p.name}</td>
                  <td className="px-3 py-1.5 text-slate-600">
                    {[p.department, p.site_id ? d.siteNames[p.site_id] : null].filter(Boolean).join("・")}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-slate-700">{p.tel}</td>
                  <td className="px-3 py-1.5 font-mono text-slate-700">{p.mobile}</td>
                  <td className="px-3 py-1.5 text-slate-700">{p.email}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Panel>
    </div>
  );
}

function History({ rows, editable = false }: { rows: RateAssignmentView[]; editable?: boolean }) {
  return (
    <div className={`mt-2 ${TABLE_BOX}`}><table className={TABLE}>
      <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
        <tr>
          <th className="px-3 py-1.5 text-left">稼働日から</th>
          <th className="px-3 py-1.5 text-left">単価表</th>
          <th className="px-3 py-1.5 text-right">日勤・平日</th>
          <th className="px-3 py-1.5 text-left">メモ</th>
          {editable && <th className="w-16 px-3 py-1.5" />}
        </tr>
      </thead>
      <tbody>
        {rows.map((h) => (
          <tr key={h.id} className="border-b border-slate-100 last:border-b-0">
            <td className="whitespace-nowrap px-3 py-1.5 text-slate-700">
              {dateLabel(h.effectiveFrom)}
              {h.current && (
                <span className="ml-1.5 rounded bg-indigo-50 px-1 text-[11px] font-semibold text-indigo-700">今</span>
              )}
              {h.upcoming && (
                <span className="ml-1.5 rounded bg-amber-50 px-1 text-[11px] font-semibold text-amber-700">予定</span>
              )}
            </td>
            <td className="px-3 py-1.5 text-slate-900">{h.cardName}</td>
            <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums text-slate-900">
              {h.headline != null ? yen(h.headline) : "—"}
            </td>
            <td className="px-3 py-1.5 text-slate-600">{h.note}</td>
            {editable && (
              <td className="px-3 py-1.5 text-right">
                <RateAssignmentDeleteButton id={h.id} />
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

function Info({ label, value }: { label: string; value: string | null }) {
  return (
    <>
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="text-slate-800">{value || <span className="text-slate-300">—</span>}</dd>
    </>
  );
}
