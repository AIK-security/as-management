// 別途加算料金・担当者の表（見る＋直す）（2026-12-16）。
//
// 🔴 見るだけの人（管制）には表だけ。事務・管理者には［追加］［直す］［消す］を出す
//   （出し分けは見た目の整理。守りは Server Action の requireRole と RLS）。
// 🔴 直すときは、その行がその場で入力欄に変わる。別の画面へ行かない。
// 🔴 消すときは、その場で確認帯に変わる（window.confirm は使わない・2026-09-04 決定）。
"use client";

import { useState } from "react";
import {
  deleteContact,
  deleteExtraCharge,
  saveContact,
  saveCustomerBilling,
  saveExtraCharge,
} from "@/app/masters/rates/actions";
import { callAction } from "@/lib/action-call";
import { FIELD, Field, Notice } from "@/components/masters/FormBits";
import type { CustomerBilling, CustomerContact, ExtraCharge } from "@/lib/rates";

const TABLE_BOX = "overflow-x-auto rounded-md border border-slate-200";
// 縦線を全部の列の間に（12/11 柴山。取引先単価の画面の表はそろえる）
const TABLE =
  "w-full border-collapse text-[13px] leading-snug [&_td]:border-l [&_th]:border-l [&_td:first-child]:border-l-0 [&_th:first-child]:border-l-0 [&_td]:border-slate-200 [&_th]:border-slate-200";
const BTN =
  "rounded-md border border-slate-300 bg-white px-2 py-1 text-[12px] font-medium text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100 disabled:opacity-50";
const PRIMARY =
  "h-9 rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white transition-all duration-150 ease-in-out hover:bg-indigo-700 disabled:opacity-50";

type Site = { id: string; name: string };

/** 現場の選択肢。今の行が付いている現場（終了した現場など）が選択肢に無ければ足す */
function siteChoices(sites: Site[], siteNames: Record<string, string>, current: string | null): Site[] {
  if (!current || sites.some((s) => s.id === current)) return sites;
  return [...sites, { id: current, name: siteNames[current] ?? "（今の現場）" }];
}

function useRun() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(fn: () => Promise<{ ok: true } | { ok: false; message: string }>): Promise<boolean> {
    setPending(true);
    setError(null);
    const r = await callAction(fn);
    setPending(false);
    if (!r.ok) setError(r.message);
    return r.ok;
  }
  return { pending, error, setError, run };
}

function DeleteButton({ onDelete }: { onDelete: () => Promise<{ ok: true } | { ok: false; message: string }> }) {
  const [asking, setAsking] = useState(false);
  const { pending, error, run } = useRun();
  if (error) return <span className="text-[11px] font-medium text-rose-700">{error}</span>;
  if (!asking) {
    return (
      <button type="button" className={BTN} onClick={() => setAsking(true)}>
        消す
      </button>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <button
        type="button"
        disabled={pending}
        onClick={() => run(onDelete)}
        className="rounded-md bg-rose-600 px-2 py-1 text-[12px] font-medium text-white transition-all duration-150 ease-in-out hover:bg-rose-700 disabled:opacity-50"
      >
        {pending ? "…" : "消す"}
      </button>
      <button type="button" className={BTN} onClick={() => setAsking(false)}>
        やめる
      </button>
    </span>
  );
}

// ─────────────────────────────────────────────────────────
// 別途加算料金
// ─────────────────────────────────────────────────────────

function ExtraForm({
  customerId,
  sites,
  initial,
  onDone,
}: {
  customerId: string;
  sites: Site[];
  initial: ExtraCharge | null;
  onDone: () => void;
}) {
  const [siteId, setSiteId] = useState(initial?.site_id ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [unit, setUnit] = useState(initial?.unit ?? "");
  const [amount, setAmount] = useState(initial?.amount != null ? String(initial.amount) : "");
  const [note, setNote] = useState(initial?.note ?? "");
  const { pending, error, run } = useRun();

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(() =>
          saveExtraCharge({ id: initial?.id ?? null, customerId, siteId: siteId || null, name, unit, amount, note }),
        );
        if (ok) onDone();
      }}
      className="flex flex-col gap-2 rounded-md border border-indigo-200 bg-indigo-50/40 p-2.5"
    >
      {error && <Notice kind="error">{error}</Notice>}
      <div className="grid grid-cols-[1fr_12rem_7rem_8rem] gap-2">
        <Field label="名前" hint="例：緊急対応・トランシーバー">
          <input required value={name} onChange={(e) => setName(e.target.value)} className={FIELD} />
        </Field>
        <Field label="どこに">
          <select value={siteId} onChange={(e) => setSiteId(e.target.value)} className={FIELD}>
            <option value="">取引先全体</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                現場：{s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="単位" hint="人/日 など">
          <input value={unit} onChange={(e) => setUnit(e.target.value)} className={FIELD} />
        </Field>
        <Field label="金額（円）" hint="実費なら空">
          <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${FIELD} text-right font-mono`} />
        </Field>
      </div>
      <Field label="備考" hint="金額で書けないもの（実費・1km×人数×日数×200 など）">
        <input value={note} onChange={(e) => setNote(e.target.value)} className={FIELD} />
      </Field>
      <div className="flex justify-end gap-2">
        <button type="button" className={BTN} onClick={onDone}>
          やめる
        </button>
        <button type="submit" disabled={pending} className={PRIMARY}>
          {pending ? "保存中…" : initial ? "保存する" : "追加する"}
        </button>
      </div>
    </form>
  );
}

export function ExtraChargesTable({
  customerId,
  rows,
  siteNames,
  sites,
  editable,
}: {
  customerId: string;
  rows: ExtraCharge[];
  siteNames: Record<string, string>;
  sites: Site[];
  editable: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null); // 行の id・"new"＝追加
  const yen = (n: number) => n.toLocaleString("ja-JP");

  return (
    <div className="flex flex-col gap-2">
      {rows.length === 0 ? (
        <p className="text-[13px] text-slate-500">ありません。</p>
      ) : (
        <div className={TABLE_BOX}>
          <table className={TABLE}>
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-3 py-1.5 text-left">名前</th>
                <th className="px-3 py-1.5 text-left">現場</th>
                <th className="px-3 py-1.5 text-right">金額</th>
                <th className="px-3 py-1.5 text-left">備考</th>
                {editable && <th className="w-32 px-3 py-1.5" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((x) =>
                editing === x.id ? (
                  <tr key={x.id} className="border-b border-slate-100 last:border-b-0">
                    <td colSpan={5} className="p-2">
                      <ExtraForm
                        customerId={customerId}
                        sites={siteChoices(sites, siteNames, x.site_id)}
                        initial={x}
                        onDone={() => setEditing(null)}
                      />
                    </td>
                  </tr>
                ) : (
                  <tr key={x.id} className="border-b border-slate-100 last:border-b-0 hover:bg-slate-50">
                    <td className="px-3 py-1.5 text-slate-900">{x.name}</td>
                    <td className="px-3 py-1.5 text-slate-600">{x.site_id ? (siteNames[x.site_id] ?? "") : "全体"}</td>
                    <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                      {x.amount != null ? yen(x.amount) : "—"}
                      {x.unit && <span className="ml-1 font-sans text-xs font-medium text-slate-500">円/{x.unit}</span>}
                    </td>
                    <td className="px-3 py-1.5 text-slate-600">{x.note}</td>
                    {editable && (
                      <td className="whitespace-nowrap px-3 py-1.5 text-right">
                        <span className="inline-flex gap-1">
                          <button type="button" className={BTN} onClick={() => setEditing(x.id)}>
                            直す
                          </button>
                          <DeleteButton onDelete={() => deleteExtraCharge({ id: x.id })} />
                        </span>
                      </td>
                    )}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      {editable &&
        (editing === "new" ? (
          <ExtraForm customerId={customerId} sites={sites} initial={null} onDone={() => setEditing(null)} />
        ) : (
          <div>
            <button type="button" className={BTN} onClick={() => setEditing("new")}>
              別途加算料金を追加
            </button>
          </div>
        ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 担当者
// ─────────────────────────────────────────────────────────

function ContactForm({
  customerId,
  sites,
  initial,
  onDone,
}: {
  customerId: string;
  sites: Site[];
  initial: CustomerContact | null;
  onDone: () => void;
}) {
  const [v, setV] = useState({
    siteId: initial?.site_id ?? "",
    name: initial?.name ?? "",
    department: initial?.department ?? "",
    tel: initial?.tel ?? "",
    fax: initial?.fax ?? "",
    mobile: initial?.mobile ?? "",
    email: initial?.email ?? "",
    note: initial?.note ?? "",
  });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setV((o) => ({ ...o, [k]: e.target.value }));
  const { pending, error, run } = useRun();

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(() =>
          saveContact({ id: initial?.id ?? null, customerId, ...v, siteId: v.siteId || null }),
        );
        if (ok) onDone();
      }}
      className="flex flex-col gap-2 rounded-md border border-indigo-200 bg-indigo-50/40 p-2.5"
    >
      {error && <Notice kind="error">{error}</Notice>}
      <div className="grid grid-cols-[12rem_1fr_12rem] gap-2">
        <Field label="氏名">
          <input required value={v.name} onChange={set("name")} className={FIELD} />
        </Field>
        <Field label="部署">
          <input value={v.department} onChange={set("department")} className={FIELD} />
        </Field>
        <Field label="どこの担当" hint="現場ごとに違う取引先">
          <select value={v.siteId} onChange={set("siteId")} className={FIELD}>
            <option value="">取引先全体</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                現場：{s.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="grid grid-cols-4 gap-2">
        <Field label="TEL">
          <input value={v.tel} onChange={set("tel")} className={`${FIELD} font-mono`} />
        </Field>
        <Field label="FAX">
          <input value={v.fax} onChange={set("fax")} className={`${FIELD} font-mono`} />
        </Field>
        <Field label="携帯">
          <input value={v.mobile} onChange={set("mobile")} className={`${FIELD} font-mono`} />
        </Field>
        <Field label="E-mail">
          <input type="email" value={v.email} onChange={set("email")} className={FIELD} />
        </Field>
      </div>
      <Field label="備考">
        <input value={v.note} onChange={set("note")} className={FIELD} />
      </Field>
      <div className="flex justify-end gap-2">
        <button type="button" className={BTN} onClick={onDone}>
          やめる
        </button>
        <button type="submit" disabled={pending} className={PRIMARY}>
          {pending ? "保存中…" : initial ? "保存する" : "追加する"}
        </button>
      </div>
    </form>
  );
}

export function ContactsTable({
  customerId,
  rows,
  siteNames,
  sites,
  editable,
}: {
  customerId: string;
  rows: CustomerContact[];
  siteNames: Record<string, string>;
  sites: Site[];
  editable: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-2">
      {rows.length === 0 ? (
        <p className="text-[13px] text-slate-500">登録されていません。</p>
      ) : (
        <div className={TABLE_BOX}>
          <table className={TABLE}>
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-3 py-1.5 text-left">氏名</th>
                <th className="px-3 py-1.5 text-left">部署・現場</th>
                <th className="px-3 py-1.5 text-left">TEL</th>
                <th className="px-3 py-1.5 text-left">携帯</th>
                <th className="px-3 py-1.5 text-left">E-mail</th>
                {editable && <th className="w-32 px-3 py-1.5" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((p) =>
                editing === p.id ? (
                  <tr key={p.id} className="border-b border-slate-100 last:border-b-0">
                    <td colSpan={6} className="p-2">
                      <ContactForm
                        customerId={customerId}
                        sites={siteChoices(sites, siteNames, p.site_id)}
                        initial={p}
                        onDone={() => setEditing(null)}
                      />
                    </td>
                  </tr>
                ) : (
                  <tr key={p.id} className="border-b border-slate-100 last:border-b-0 hover:bg-slate-50">
                    <td className="px-3 py-1.5 text-slate-900">{p.name}</td>
                    <td className="px-3 py-1.5 text-slate-600">
                      {[p.department, p.site_id ? siteNames[p.site_id] : null].filter(Boolean).join("・")}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-slate-700">{p.tel}</td>
                    <td className="px-3 py-1.5 font-mono text-slate-700">{p.mobile}</td>
                    <td className="px-3 py-1.5 text-slate-700">{p.email}</td>
                    {editable && (
                      <td className="whitespace-nowrap px-3 py-1.5 text-right">
                        <span className="inline-flex gap-1">
                          <button type="button" className={BTN} onClick={() => setEditing(p.id)}>
                            直す
                          </button>
                          <DeleteButton onDelete={() => deleteContact({ id: p.id })} />
                        </span>
                      </td>
                    )}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      {editable &&
        (editing === "new" ? (
          <ContactForm customerId={customerId} sites={sites} initial={null} onDone={() => setEditing(null)} />
        ) : (
          <div>
            <button type="button" className={BTN} onClick={() => setEditing("new")}>
              担当者を追加
            </button>
          </div>
        ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 請求情報
//   🔴 請求名は出すが直させない（管制の得意先マスタと取り込みの列）
// ─────────────────────────────────────────────────────────

function Info({ label, value }: { label: string; value: string | null }) {
  return (
    <>
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="text-slate-800">{value || <span className="text-slate-300">—</span>}</dd>
    </>
  );
}

export function BillingInfo({ customer: c, editable }: { customer: CustomerBilling; editable: boolean }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState({
    invoiceRegistrationNo: c.invoice_registration_no ?? "",
    billToAddress: c.bill_to_address ?? "",
    closingDay: c.closing_day != null ? String(c.closing_day) : "",
    invoiceDueNote: c.invoice_due_note ?? "",
    paymentNote: c.payment_note ?? "",
    usesDesignatedInvoice: c.uses_designated_invoice,
    billingNote: c.billing_note ?? "",
  });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setV((o) => ({ ...o, [k]: e.target.value }));
  const { pending, error, run } = useRun();

  if (editing) {
    return (
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await run(() => saveCustomerBilling({ customerId: c.id, ...v }));
          if (ok) setEditing(false);
        }}
        className="flex flex-col gap-2 rounded-md border border-indigo-200 bg-indigo-50/40 p-2.5"
      >
        {error && <Notice kind="error">{error}</Notice>}
        <div className="grid grid-cols-[14rem_1fr] gap-2">
          <Field label="登録番号" hint="T＋13桁">
            <input value={v.invoiceRegistrationNo} onChange={set("invoiceRegistrationNo")} className={`${FIELD} font-mono`} />
          </Field>
          <Field label="請求先の住所" hint="発注者と違うとき">
            <input value={v.billToAddress} onChange={set("billToAddress")} className={FIELD} />
          </Field>
        </div>
        <div className="grid grid-cols-[8rem_1fr_1fr_9rem] gap-2">
          <Field label="締日">
            <select value={v.closingDay} onChange={set("closingDay")} className={FIELD}>
              <option value="">—</option>
              {Array.from({ length: 30 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {d}日
                </option>
              ))}
              <option value="31">末日</option>
            </select>
          </Field>
          <Field label="必着日" hint="例：翌月5日必着">
            <input value={v.invoiceDueNote} onChange={set("invoiceDueNote")} className={FIELD} />
          </Field>
          <Field label="支払日" hint="例：翌月末払い">
            <input value={v.paymentNote} onChange={set("paymentNote")} className={FIELD} />
          </Field>
          <Field label="指定請求書">
            <select
              value={v.usesDesignatedInvoice ? "1" : "0"}
              onChange={(e) => setV((o) => ({ ...o, usesDesignatedInvoice: e.target.value === "1" }))}
              className={FIELD}
            >
              <option value="0">なし</option>
              <option value="1">あり</option>
            </select>
          </Field>
        </div>
        <Field label="備考">
          <input value={v.billingNote} onChange={set("billingNote")} className={FIELD} />
        </Field>
        <p className="text-[11px] font-medium text-slate-500">請求名は得意先マスタで直します（管制・管理者）。</p>
        <div className="flex justify-end gap-2">
          <button type="button" className={BTN} onClick={() => setEditing(false)}>
            やめる
          </button>
          <button type="submit" disabled={pending} className={PRIMARY}>
            {pending ? "保存中…" : "保存する"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-2">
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
      {editable && (
        <div>
          <button type="button" className={BTN} onClick={() => setEditing(true)}>
            請求情報を直す
          </button>
        </div>
      )}
    </div>
  );
}
