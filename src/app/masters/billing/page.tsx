// 請求先・工事件名（2026-12-24）。設計は docs/billing-hierarchy-design.md §6-4。
//
// 🔴 形は単価画面と同じ：左に取引先の一覧・右に開いた取引先の 請求先 → 工事件名 → 現場。
// 🔴 見られる範囲は単価と同じ（rates_view）。書き換えは billing_edit。最後の砦は RLS。
// 🔴 開いた取引先は URL（?c=）に持つ。
import Link from "next/link";
import { can, requirePermission } from "@/lib/auth";
import { groupByKana } from "@/lib/board-format";
import {
  getBillingPageData,
  type BillingCustomerDetail,
  type BillingCustomerSummary,
  type BillingDestinationView,
} from "@/lib/billing";
import { BillingDeleteButton, DestinationForm, TitleRow, WorkTitleForm } from "@/components/masters/BillingEdit";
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
          <span>紐づいていない現場</span>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {/* 🔴 50音順だけだと、よく使う会社を毎回探すことになる（12/29 西牧さん）。下のあかさたなにも同じ会社が出る */}
          {data.frequent.length > 0 && (
            <KanaGroup
              key={`frequent|${onlyUnlinked}`}
              label="取引の多い取引先"
              suffix=""
              count={data.frequent.length}
              initialOpen
            >
              {data.frequent.map((c) => (
                <CustomerItem
                  key={c.customerId}
                  c={c}
                  active={c.customerId === openId}
                  to={href(q, c.customerId, onlyUnlinked)}
                />
              ))}
            </KanaGroup>
          )}
          {groups.map((g) => (
            <KanaGroup
              // 🔴 検索語・タブが変わったら作り直す（開閉を初期値に戻す）
              key={`${onlyUnlinked}|${q}|${g.label}`}
              label={g.label}
              count={g.items.length}
              initialOpen={
                !!q || g.items.some((c) => c.customerId === openId && !data.frequent.some((f) => f.customerId === openId))
              }
            >
              {g.items.map((c) => (
                <CustomerItem
                  key={c.customerId}
                  c={c}
                  active={c.customerId === openId}
                  to={href(q, c.customerId, onlyUnlinked)}
                />
              ))}
            </KanaGroup>
          ))}
          {groups.length === 0 && (
            <li className="px-3 py-3 text-[13px] leading-snug text-slate-500">
              {q
                ? `「${q}」に当たるものはありません。`
                : onlyUnlinked
                  ? "工事件名に紐づいていない現場はありません。"
                  : "現場のある取引先はまだありません。"}
            </li>
          )}
        </ul>
        <div className="border-t border-slate-100 px-3 py-1.5 text-xs font-medium text-slate-500">
          {data.customers.length} 社{!q && !onlyUnlinked && "（以前からの現場の無い取引先は検索で出ます）"}
        </div>
      </section>

      {/* ── 右：開いた取引先の中身 ─────────────────────── */}
      <section className="min-h-0 flex-1 overflow-y-auto">
        {data.detail ? (
          // 🔴 取引先を替えたら作り直す（前の取引先で選んだチェックや書きかけを持ち越さない）
          <CustomerDetail key={openId} d={data.detail} editable={editable} />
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

function CustomerItem({ c, active, to }: { c: BillingCustomerSummary; active: boolean; to: string }) {
  return (
    <li>
      <Link
        href={to}
        className={[
          "block border-b border-l-2 border-b-slate-100 px-3 py-1.5 transition-all duration-150 ease-in-out",
          active ? "border-l-indigo-600 bg-indigo-50" : "border-l-transparent hover:bg-slate-50",
        ].join(" ")}
      >
        <div className="flex items-baseline gap-2 text-[13px]">
          <span className={`min-w-0 flex-1 truncate ${active ? "font-semibold text-indigo-700" : "text-slate-900"}`}>
            {c.name}
          </span>
          {c.titles > 0 && <span className="shrink-0 text-[11px] font-medium text-slate-400">件名 {c.titles}</span>}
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
}

type DestOption = { id: string; label: string };

function CustomerDetail({ d, editable }: { d: BillingCustomerDetail; editable: boolean }) {
  const options: DestOption[] = d.destinations
    .filter((x) => x.status === "active")
    .map((x) => ({ id: x.id, label: x.office_name }));

  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-[18px] font-semibold tracking-tight text-slate-900">{d.customer.name}</h1>
      {editable && (
        <div className="flex flex-col items-start gap-2">
          <DestinationForm customer={d.customer} sites={d.sites} />
          <WorkTitleForm customerId={d.customer.id} destinations={options} sites={d.sites} />
        </div>
      )}

      {/* 🔴 現場の一覧はここに出さない（いちばん下の階層が目立ち、請求先・工事件名が埋もれるため）。件数だけ知らせる */}
      {d.unlinkedCount > 0 && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] font-medium text-amber-800">
          工事件名に紐づいていない現場が {d.unlinkedCount} 件あります
        </p>
      )}

      {d.destinations.map((dest) => (
        <DestinationPanel key={dest.id} dest={dest} options={options} d={d} editable={editable} />
      ))}

      {d.looseTitles.length > 0 && (
        <section className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
          <h2 className="mb-2 text-[16px] font-semibold tracking-tight text-slate-900">
            請求先なし<span className="ml-2 text-xs font-medium text-slate-500">取引先へ直接</span>
          </h2>
          {d.looseTitles.map((t) => (
            <TitleRow
              key={t.id}
              customerId={d.customer.id}
              title={t}
              destinations={options}
              sites={d.sites}
              editable={editable}
            />
          ))}
        </section>
      )}

      {d.destinations.length === 0 && d.looseTitles.length === 0 && (
        <p className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-4 text-[13px] text-slate-500">
          請求先・工事件名はまだありません。
        </p>
      )}
    </div>
  );
}

function DestinationPanel({
  dest,
  options,
  d,
  editable,
}: {
  dest: BillingDestinationView;
  options: DestOption[];
  d: BillingCustomerDetail;
  editable: boolean;
}) {
  const c = d.customer;
  // 停止中の請求先の工事件名を編集するとき、いまの請求先が選択肢から消えて別物に変わるのを防ぐ
  const titleOptions = options.some((o) => o.id === dest.id) ? options : [...options, { id: dest.id, label: dest.office_name }];
  // 請求先に値があればそれ、無ければ取引先の値。どちらも無い項目は出さない
  const closing = dest.closing_day ?? c.closing_day;
  const designated = dest.uses_designated_invoice ?? c.uses_designated_invoice;
  const facts: [string, string | null][] = [
    ["担当", dest.contact_name],
    ["締日", closing == null ? null : closing === 31 ? "末日" : `${closing}日`],
    ["必着", dest.invoice_due_note ?? c.invoice_due_note],
    ["支払", dest.payment_note ?? c.payment_note],
    ["指定請求書", designated ? "あり" : null],
    ["送り方", dest.delivery_note],
    ["住所", dest.address ?? c.bill_to_address],
    ["メモ", dest.note],
  ];
  const shown = facts.filter(([, v]) => v);

  return (
    <section
      className={`rounded-lg border border-slate-200 bg-white p-3 shadow-sm ${dest.status === "inactive" ? "opacity-60" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-[16px] font-semibold tracking-tight text-slate-900">
          {dest.office_name}
          {dest.status === "inactive" && <span className="ml-1.5 text-xs font-medium text-slate-500">停止中</span>}
        </h2>
        {editable && (
          <>
            <DestinationForm customer={c} dest={dest} />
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
      <div className="mt-2">
        {dest.titles.map((t) => (
          <TitleRow
            key={t.id}
            customerId={c.id}
            title={t}
            destinations={titleOptions}
            sites={d.sites}
            editable={editable}
          />
        ))}
        {dest.titles.length === 0 && <p className="text-[13px] text-slate-500">工事件名はまだありません。</p>}
      </div>
    </section>
  );
}
