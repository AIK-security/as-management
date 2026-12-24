// 請求先・工事件名の書き換え部品（2026-12-24）。［請求先・工事件名を編集］の権限がある人にだけ出す。
//
// 🔴 出し分けは見た目の整理。守りは Server Action の requirePermission と RLS。
// 🔴 window.confirm は使わない（2026-09-04 決定）。消す・外すはその場で確認に変わる。
"use client";

import { useState } from "react";
import {
  deleteBillingItem,
  linkSites,
  saveDestination,
  saveWorkTitle,
  unlinkSite,
  type BillingActionResult,
} from "@/app/masters/billing/actions";
import { callAction } from "@/lib/action-call";
import { FIELD, Field, Notice } from "@/components/masters/FormBits";
import type { BillingCustomerDetail, BillingDestinationView, BillingTarget, UnlinkedSite } from "@/lib/billing";

const BTN =
  "whitespace-nowrap rounded-md border border-slate-300 bg-white px-2 py-1 text-[12px] font-medium text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100 disabled:opacity-50";
const PRIMARY =
  "h-9 whitespace-nowrap rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white transition-all duration-150 ease-in-out hover:bg-indigo-700 disabled:opacity-50";
const BOX = "flex w-full flex-col gap-2 rounded-md border border-indigo-200 bg-indigo-50/40 p-2.5";

/** 保存中・エラーの扱いを1か所に */
function useRun() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(fn: () => Promise<BillingActionResult>): Promise<boolean> {
    setPending(true);
    setError(null);
    const r = await callAction(fn);
    setPending(false);
    if (!r.ok) setError(r.message);
    return r.ok;
  }
  return { pending, error, setError, run };
}

/** 押すと確認に変わる小さなボタン（消す・外す） */
function ConfirmButton({ label, action }: { label: string; action: () => Promise<BillingActionResult> }) {
  const [asking, setAsking] = useState(false);
  const { pending, error, setError, run } = useRun();

  if (!asking) {
    return (
      <button type="button" className={BTN} onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {error ? (
        <span className="text-[12px] font-medium text-rose-700">{error}</span>
      ) : (
        <button
          type="button"
          disabled={pending}
          onClick={() => run(action)}
          className="rounded-md bg-rose-600 px-2 py-1 text-[12px] font-medium text-white transition-all duration-150 ease-in-out hover:bg-rose-700 disabled:opacity-50"
        >
          {pending ? "…" : `${label}（戻せません）`}
        </button>
      )}
      <button
        type="button"
        className={BTN}
        disabled={pending}
        onClick={() => {
          setAsking(false);
          setError(null);
        }}
      >
        {error ? "閉じる" : "やめる"}
      </button>
    </span>
  );
}

export function BillingDeleteButton({ kind, id }: { kind: "destination" | "title"; id: string }) {
  return <ConfirmButton label="消す" action={() => deleteBillingItem({ kind, id })} />;
}

export function LinkRemoveButton({ id }: { id: string }) {
  return <ConfirmButton label="外す" action={() => unlinkSite({ id })} />;
}

// ─────────────────────────────────────────────────────────
// 請求先
// ─────────────────────────────────────────────────────────

export function DestinationForm({
  customer,
  contacts,
  dest,
}: {
  customer: BillingCustomerDetail["customer"];
  contacts: BillingCustomerDetail["contacts"];
  /** あれば直す。無ければ追加 */
  dest?: BillingDestinationView;
}) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" className={BTN} onClick={() => setOpen(true)}>
        {dest ? "直す" : "請求先を追加"}
      </button>
    );
  }
  // 開くたびに作り直す＝やめたときの書きかけが残らない
  return <DestinationFields customer={customer} contacts={contacts} dest={dest} onClose={() => setOpen(false)} />;
}

function DestinationFields({
  customer,
  contacts,
  dest,
  onClose,
}: {
  customer: BillingCustomerDetail["customer"];
  contacts: BillingCustomerDetail["contacts"];
  dest?: BillingDestinationView;
  onClose: () => void;
}) {
  const [v, setV] = useState({
    officeName: dest?.office_name ?? "",
    contactId: dest?.contact_id ?? "",
    address: dest?.address ?? "",
    closingDay: dest?.closing_day != null ? String(dest.closing_day) : "",
    invoiceDueNote: dest?.invoice_due_note ?? "",
    paymentNote: dest?.payment_note ?? "",
    designatedInvoice: (dest?.uses_designated_invoice == null
      ? ""
      : dest.uses_designated_invoice
        ? "yes"
        : "no") as "" | "yes" | "no",
    deliveryNote: dest?.delivery_note ?? "",
    note: dest?.note ?? "",
    active: dest ? dest.status === "active" : true,
  });
  const { pending, error, run } = useRun();
  const set = (patch: Partial<typeof v>) => setV((prev) => ({ ...prev, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (await run(() => saveDestination({ id: dest?.id ?? null, customerId: customer.id, ...v }))) onClose();
  }

  const same = (s: string | null) => `取引先と同じ${s ? `（${s}）` : ""}`;

  return (
    <form onSubmit={submit} className={BOX}>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="grid grid-cols-2 gap-2">
        <Field label="作業所名" hint="担当者だけでもよい">
          <input value={v.officeName} onChange={(e) => set({ officeName: e.target.value })} className={FIELD} />
        </Field>
        <Field label="担当者" hint="替わったらここで選び直す。一覧に無い人は「単価」画面の担当者で追加">
          <select value={v.contactId} onChange={(e) => set({ contactId: e.target.value })} className={FIELD}>
            <option value="">（なし）</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.department ? `（${c.department}）` : ""}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="送付先の住所">
        <input value={v.address} onChange={(e) => set({ address: e.target.value })} className={FIELD} />
      </Field>
      <div className="grid grid-cols-4 gap-2">
        <Field label="締日">
          <select value={v.closingDay} onChange={(e) => set({ closingDay: e.target.value })} className={FIELD}>
            <option value="">{same(closingLabel(customer.closing_day))}</option>
            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {closingLabel(d)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="必着日">
          <input
            value={v.invoiceDueNote}
            onChange={(e) => set({ invoiceDueNote: e.target.value })}
            placeholder={same(customer.invoice_due_note)}
            className={FIELD}
          />
        </Field>
        <Field label="支払日">
          <input
            value={v.paymentNote}
            onChange={(e) => set({ paymentNote: e.target.value })}
            placeholder={same(customer.payment_note)}
            className={FIELD}
          />
        </Field>
        <Field label="指定請求書">
          <select
            value={v.designatedInvoice}
            onChange={(e) => set({ designatedInvoice: e.target.value as "" | "yes" | "no" })}
            className={FIELD}
          >
            <option value="">{same(customer.uses_designated_invoice ? "あり" : "なし")}</option>
            <option value="yes">あり</option>
            <option value="no">なし</option>
          </select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="送り方" hint="郵送・メールなど">
          <input value={v.deliveryNote} onChange={(e) => set({ deliveryNote: e.target.value })} className={FIELD} />
        </Field>
        <Field label="メモ">
          <input value={v.note} onChange={(e) => set({ note: e.target.value })} className={FIELD} />
        </Field>
      </div>
      <FormFoot
        isEdit={!!dest}
        active={v.active}
        setActive={(active) => set({ active })}
        pending={pending}
        onClose={onClose}
      />
    </form>
  );
}

/** 31 → 末日。未設定は null */
function closingLabel(day: number | null): string | null {
  if (day == null) return null;
  return day === 31 ? "末日" : `${day}日`;
}

function FormFoot({
  isEdit,
  active,
  setActive,
  pending,
  onClose,
}: {
  isEdit: boolean;
  active: boolean;
  setActive: (v: boolean) => void;
  pending: boolean;
  onClose: () => void;
}) {
  return (
    <div className="flex items-center gap-2">
      {isEdit && (
        <label className="flex items-center gap-1.5 text-[13px] text-slate-700">
          <input
            type="checkbox"
            checked={!active}
            onChange={(e) => setActive(!e.target.checked)}
            className="accent-indigo-600"
          />
          停止（付ける先に出さない。過去の分は残る）
        </label>
      )}
      <button type="button" className={`${BTN} ml-auto`} onClick={onClose}>
        やめる
      </button>
      <button type="submit" disabled={pending} className={PRIMARY}>
        {pending ? "保存中…" : isEdit ? "保存" : "追加"}
      </button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 工事件名
// ─────────────────────────────────────────────────────────

type DestOption = { id: string; label: string };

export function WorkTitleForm({
  customerId,
  destinations,
  title,
  defaultDestinationId = "",
}: {
  customerId: string;
  destinations: DestOption[];
  title?: { id: string; name: string; note: string | null; destination_id: string | null; status: string };
  defaultDestinationId?: string;
}) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" className={BTN} onClick={() => setOpen(true)}>
        {title ? "直す" : "工事件名を追加"}
      </button>
    );
  }
  return (
    <WorkTitleFields
      customerId={customerId}
      destinations={destinations}
      title={title}
      defaultDestinationId={defaultDestinationId}
      onClose={() => setOpen(false)}
    />
  );
}

function WorkTitleFields({
  customerId,
  destinations,
  title,
  defaultDestinationId,
  onClose,
}: {
  customerId: string;
  destinations: DestOption[];
  title?: { id: string; name: string; note: string | null; destination_id: string | null; status: string };
  defaultDestinationId: string;
  onClose: () => void;
}) {
  const [name, setName] = useState(title?.name ?? "");
  const [destinationId, setDestinationId] = useState(title ? (title.destination_id ?? "") : defaultDestinationId);
  const [note, setNote] = useState(title?.note ?? "");
  const [active, setActive] = useState(title ? title.status === "active" : true);
  const { pending, error, run } = useRun();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const ok = await run(() =>
      saveWorkTitle({ id: title?.id ?? null, customerId, destinationId, name, note, active }),
    );
    if (ok) onClose();
  }

  return (
    <form onSubmit={submit} className={BOX}>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="grid grid-cols-[2fr_1fr_1fr] gap-2">
        <Field label="工事件名" hint="請求書に載る名前">
          <input required value={name} onChange={(e) => setName(e.target.value)} className={FIELD} />
        </Field>
        <Field label="請求先" hint={title ? "変えると過去の分も移る" : undefined}>
          <select value={destinationId} onChange={(e) => setDestinationId(e.target.value)} className={FIELD}>
            <option value="">分けない（取引先へ直接）</option>
            {destinations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="メモ">
          <input value={note} onChange={(e) => setNote(e.target.value)} className={FIELD} />
        </Field>
      </div>
      <FormFoot isEdit={!!title} active={active} setActive={setActive} pending={pending} onClose={onClose} />
    </form>
  );
}

// ─────────────────────────────────────────────────────────
// 現場のひも付け
// ─────────────────────────────────────────────────────────

/** まだ付いていない現場。複数選んでまとめて付ける */
export function UnlinkedSites({
  customerId,
  sites,
  targets,
}: {
  customerId: string;
  sites: UnlinkedSite[];
  targets: BillingTarget[];
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const [from, setFrom] = useState("");
  const { pending, error, run } = useRun();

  // 付け終わった現場は一覧から消える。消えたものを選んだままにしない
  const chosen = picked.filter((id) => sites.some((s) => s.siteId === id));
  const all = chosen.length === sites.length;

  async function submit(to: string) {
    const ok = await run(() => linkSites({ customerId, siteIds: chosen, target: to, effectiveFrom: from }));
    if (ok) {
      setPicked([]);
      setFrom("");
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2 text-[12px] font-medium text-slate-500">
        <input
          type="checkbox"
          checked={all}
          onChange={() => setPicked(all ? [] : sites.map((s) => s.siteId))}
          className="accent-indigo-600"
        />
        全部選ぶ
      </label>
      <ul className="grid max-h-80 grid-cols-2 gap-x-4 overflow-y-auto rounded-md border border-slate-200">
        {sites.map((s) => (
          <li key={s.siteId}>
            <label className="flex cursor-pointer items-baseline gap-2 border-b border-slate-100 px-2 py-1.5 text-[13px] text-slate-900 transition-all duration-150 ease-in-out hover:bg-slate-50">
              <input
                type="checkbox"
                checked={chosen.includes(s.siteId)}
                onChange={(e) =>
                  setPicked(e.target.checked ? [...chosen, s.siteId] : chosen.filter((id) => id !== s.siteId))
                }
                className="accent-indigo-600"
              />
              <span className="min-w-0 flex-1">
                {s.name}
                {s.inactive && <span className="ml-1 text-xs text-slate-400">（停止中）</span>}
              </span>
              <span className="shrink-0 text-[11px] tabular-nums text-slate-500">
                {s.lastWorkDate ? `最終 ${s.lastWorkDate.replaceAll("-", "/")}` : "配置なし"}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-60 flex-1">
          <Field label="付ける先" hint={targets.length === 0 ? "先に請求先か工事件名を追加してください" : undefined}>
            <select value={target} onChange={(e) => setTarget(e.target.value)} className={FIELD}>
              <option value="">選んでください</option>
              {targets.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="この稼働日の分から" hint="空なら最初の配置日から">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={FIELD} />
        </Field>
        <button
          type="button"
          className={PRIMARY}
          disabled={pending || chosen.length === 0 || !target}
          onClick={() => submit(target)}
        >
          {pending ? "保存中…" : `${chosen.length} 現場に付ける`}
        </button>
        <button
          type="button"
          className={`${BTN} h-9`}
          disabled={pending || chosen.length === 0}
          onClick={() => submit("none")}
        >
          工事件名は不要
        </button>
      </div>
    </div>
  );
}

/** 付いている現場の付け先を、日付から変える */
export function SiteRelinkForm({
  customerId,
  siteId,
  targets,
  today,
}: {
  customerId: string;
  siteId: string;
  targets: BillingTarget[];
  today: string;
}) {
  const [target, setTarget] = useState("");
  const [from, setFrom] = useState(today);
  const { pending, error, run } = useRun();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (await run(() => linkSites({ customerId, siteIds: [siteId], target, effectiveFrom: from }))) setTarget("");
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-60 flex-1">
          <Field label="付ける先を変える">
            <select required value={target} onChange={(e) => setTarget(e.target.value)} className={FIELD}>
              <option value="">選んでください</option>
              {targets.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
              <option value="none">工事件名は不要（取引先へ直接）</option>
            </select>
          </Field>
        </div>
        <Field label="この稼働日の分から">
          <input type="date" required value={from} onChange={(e) => setFrom(e.target.value)} className={FIELD} />
        </Field>
        <button type="submit" disabled={pending} className={PRIMARY}>
          {pending ? "保存中…" : "変える"}
        </button>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </form>
  );
}
