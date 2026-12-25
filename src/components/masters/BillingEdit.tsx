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
import type { BillingCustomerDetail, BillingDestinationView, PickableSite, WorkTitleView } from "@/lib/billing";

const BTN =
  "whitespace-nowrap rounded-md border border-slate-300 bg-white px-2 py-1 text-[12px] font-medium text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100 disabled:opacity-50";
const PRIMARY =
  "h-9 whitespace-nowrap rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white transition-all duration-150 ease-in-out hover:bg-indigo-700 disabled:opacity-50";
/** 会社名の下に縦に並べる追加ボタン */
const ADD =
  "h-10 w-56 rounded-md border border-indigo-300 bg-white px-4 text-left text-[15px] font-semibold text-indigo-700 shadow-sm transition-all duration-150 ease-in-out hover:bg-indigo-50";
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

/** 押すと「〜しますか？ はい／いいえ」に変わる小さなボタン（消す・外す） */
function ConfirmButton({
  label,
  question,
  action,
}: {
  label: string;
  question: string;
  action: () => Promise<BillingActionResult>;
}) {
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
        <>
          <span className="text-[12px] font-medium text-slate-700">{question}</span>
          <button
            type="button"
            disabled={pending}
            onClick={() => run(action)}
            className="rounded-md bg-rose-600 px-2.5 py-1 text-[12px] font-medium text-white transition-all duration-150 ease-in-out hover:bg-rose-700 disabled:opacity-50"
          >
            {pending ? "…" : "はい"}
          </button>
        </>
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
        {error ? "閉じる" : "いいえ"}
      </button>
    </span>
  );
}

export function BillingDeleteButton({ kind, id }: { kind: "destination" | "title"; id: string }) {
  return (
    <ConfirmButton
      label="消す"
      question={`この${kind === "destination" ? "請求先" : "工事件名"}を消しますか？（戻せません）`}
      action={() => deleteBillingItem({ kind, id })}
    />
  );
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
      <button type="button" className={dest ? BTN : ADD} onClick={() => setOpen(true)}>
        {dest ? "編集" : "＋ 請求先を追加"}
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
  // null ＝登録済みから選ぶ。［＋ 担当者を追加］を押したときだけ入力欄を出す
  const [newContact, setNewContact] = useState<{ name: string; department: string; tel: string } | null>(null);
  const { pending, error, run } = useRun();
  const set = (patch: Partial<typeof v>) => setV((prev) => ({ ...prev, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (await run(() => saveDestination({ id: dest?.id ?? null, customerId: customer.id, ...v, newContact }))) onClose();
  }

  const same = (s: string | null) => `取引先と同じ${s ? `（${s}）` : ""}`;

  return (
    <form onSubmit={submit} className={BOX}>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="grid grid-cols-2 gap-2">
        <Field label="作業所名">
          <input value={v.officeName} onChange={(e) => set({ officeName: e.target.value })} className={FIELD} />
        </Field>
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Field label="担当者" hint="単価マスタに登録された担当者を参照。ここから追加可能です">
              <select
                value={newContact ? "" : v.contactId}
                disabled={!!newContact}
                onChange={(e) => set({ contactId: e.target.value })}
                className={`${FIELD} disabled:bg-slate-100 disabled:text-slate-400`}
              >
                <option value="">{newContact ? "（下で追加する人）" : "（なし）"}</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <button
            type="button"
            className={`${BTN} h-9`}
            onClick={() => setNewContact(newContact ? null : { name: "", department: "", tel: "" })}
          >
            {newContact ? "追加をやめる" : "＋ 担当者を追加"}
          </button>
        </div>
      </div>
      {newContact && (
        <div className="grid grid-cols-3 gap-2 rounded-md border border-slate-200 bg-white p-2">
          <Field label="追加する担当者の氏名">
            <input
              required
              autoFocus
              value={newContact.name}
              onChange={(e) => setNewContact({ ...newContact, name: e.target.value })}
              className={FIELD}
            />
          </Field>
          <Field label="部署" hint="任意">
            <input
              value={newContact.department}
              onChange={(e) => setNewContact({ ...newContact, department: e.target.value })}
              className={FIELD}
            />
          </Field>
          <Field label="電話番号" hint="任意">
            <input
              value={newContact.tel}
              onChange={(e) => setNewContact({ ...newContact, tel: e.target.value })}
              className={FIELD}
            />
          </Field>
        </div>
      )}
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
          停止（もう使わない。登録は残る）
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
  sites = [],
}: {
  customerId: string;
  destinations: DestOption[];
  title?: WorkTitleView;
  /** ［現場名から選ぶ］の元。追加のときだけ使う */
  sites?: PickableSite[];
}) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" className={title ? BTN : ADD} onClick={() => setOpen(true)}>
        {title ? "編集" : "＋ 工事件名を追加"}
      </button>
    );
  }
  return (
    <WorkTitleFields
      customerId={customerId}
      destinations={destinations}
      title={title}
      sites={sites}
      onClose={() => setOpen(false)}
    />
  );
}

function WorkTitleFields({
  customerId,
  destinations,
  title,
  sites,
  onClose,
}: {
  customerId: string;
  destinations: DestOption[];
  title?: WorkTitleView;
  sites: PickableSite[];
  onClose: () => void;
}) {
  const [name, setName] = useState(title?.name ?? "");
  const [destinationId, setDestinationId] = useState(title?.destination_id ?? "");
  const [note, setNote] = useState(title?.note ?? "");
  const [active, setActive] = useState(title ? title.status === "active" : true);
  const [siteId, setSiteId] = useState("");
  const unlinked = title ? [] : sites.filter((s) => s.titles.length === 0);
  const picked = unlinked.find((s) => s.siteId === siteId);
  const { pending, error, run } = useRun();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const ok = await run(() =>
      saveWorkTitle({ id: title?.id ?? null, customerId, destinationId, name, note, active, siteId: picked?.siteId ?? null }),
    );
    if (ok) onClose();
  }

  return (
    <form onSubmit={submit} className={BOX}>
      {error && <Notice kind="error">{error}</Notice>}
      <div className={`grid gap-2 ${unlinked.length > 0 ? "grid-cols-[2fr_1fr_1fr_1fr]" : "grid-cols-[2fr_1fr_1fr]"}`}>
        <Field label="工事件名" hint="請求書に載る名前">
          <input required value={name} onChange={(e) => setName(e.target.value)} className={FIELD} />
        </Field>
        {unlinked.length > 0 && (
          <Field label="現場名から選ぶ" hint="任意">
            <select
              value={siteId}
              onChange={(e) => {
                setSiteId(e.target.value);
                const s = unlinked.find((x) => x.siteId === e.target.value);
                if (s) setName(s.name);
              }}
              className={FIELD}
            >
              <option value="">（選ばない）</option>
              {unlinked.map((s) => (
                <option key={s.siteId} value={s.siteId}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="請求先">
          <select value={destinationId} onChange={(e) => setDestinationId(e.target.value)} className={FIELD}>
            <option value="">請求先なし（取引先へ直接）</option>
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
      {picked && (
        <p className="text-[12px] font-medium text-indigo-700">
          追加と同時に、現場「{picked.name}」をこの工事件名に紐づけます。
        </p>
      )}
      <FormFoot isEdit={!!title} active={active} setActive={setActive} pending={pending} onClose={onClose} />
    </form>
  );
}

// ─────────────────────────────────────────────────────────
// 工事件名の行と、現場の紐づけ
// ─────────────────────────────────────────────────────────

/** 工事件名の1行。ふだんは閉じ、名前を押すと紐づいている現場が縦に並ぶ（2026-12-25 柴山） */
export function TitleRow({
  customerId,
  title,
  destinations,
  sites,
  editable,
}: {
  customerId: string;
  title: WorkTitleView;
  destinations: DestOption[];
  sites: PickableSite[];
  editable: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const stopped = title.status === "inactive";

  return (
    <div className="border-t border-slate-100 py-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((x) => !x)}
          aria-expanded={open}
          className={`mr-auto flex min-w-0 items-baseline gap-2 rounded px-1 py-0.5 text-left transition-all duration-150 ease-in-out hover:bg-slate-50 ${stopped ? "opacity-60" : ""}`}
        >
          <span
            className={`inline-block w-3 text-[11px] text-slate-400 transition-transform duration-150 ${open ? "rotate-90" : ""}`}
          >
            ▶
          </span>
          <span className="text-[14px] font-semibold text-slate-900">{title.name}</span>
          {stopped && <span className="text-xs font-medium text-slate-500">停止中</span>}
          <span className="shrink-0 text-[12px] font-medium tabular-nums text-slate-500">
            現場 {title.sites.length}件
          </span>
          {title.note && <span className="text-[12px] text-slate-500">{title.note}</span>}
        </button>
        {editable && (
          <>
            {!stopped && (
              <button type="button" className={BTN} aria-expanded={adding} onClick={() => setAdding((x) => !x)}>
                現場を追加
              </button>
            )}
            <WorkTitleForm customerId={customerId} destinations={destinations} title={title} />
            <BillingDeleteButton kind="title" id={title.id} />
          </>
        )}
      </div>

      {adding && !stopped && (
        <AddSites
          customerId={customerId}
          workTitleId={title.id}
          sites={sites}
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            setOpen(true);
          }}
        />
      )}

      {open && (
        <ul className="ml-6 mt-1">
          {title.sites.map((s) => (
            <li
              key={s.linkId}
              className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-1 py-1 text-[13px] text-slate-700 transition-all duration-150 ease-in-out hover:bg-slate-50"
            >
              <span className="mr-auto">
                {s.name}
                {s.inactive && <span className="ml-1 text-xs text-slate-400">（停止中）</span>}
                {s.otherTitles.length > 0 && (
                  <span className="ml-2 text-[11px] text-slate-500">ほかに「{s.otherTitles.join("」「")}」</span>
                )}
              </span>
              {editable && (
                <ConfirmButton
                  label="外す"
                  question="この工事件名から解除しますか？"
                  action={() => unlinkSite({ linkId: s.linkId })}
                />
              )}
            </li>
          ))}
          {title.sites.length === 0 && (
            <li className="px-1 py-1 text-[12px] text-slate-500">紐づいている現場はまだありません。</li>
          )}
        </ul>
      )}
    </div>
  );
}

/** ［現場を追加］。まだ紐づいていない現場を上に、ほかの工事件名に紐づいている現場を下に出す */
function AddSites({
  customerId,
  workTitleId,
  sites,
  onClose,
  onAdded,
}: {
  customerId: string;
  workTitleId: string;
  sites: PickableSite[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const { pending, error, run } = useRun();

  const candidates = sites.filter((s) => !s.titles.some((t) => t.id === workTitleId));
  const chosen = picked.filter((id) => candidates.some((s) => s.siteId === id));
  const groups = [
    { label: "まだ紐づいていない現場", rows: candidates.filter((s) => s.titles.length === 0) },
    { label: "ほかの工事件名に紐づいている現場", rows: candidates.filter((s) => s.titles.length > 0) },
  ].filter((g) => g.rows.length > 0);

  async function submit() {
    if (await run(() => linkSites({ customerId, siteIds: chosen, workTitleId }))) onAdded();
  }

  return (
    <div className={`${BOX} mt-1.5`}>
      {groups.length === 0 && <p className="text-[13px] text-slate-600">追加できる現場はありません。</p>}
      {groups.length > 0 && (
        <div className="max-h-80 overflow-y-auto rounded-md border border-slate-200 bg-white">
          {groups.map((g) => (
            <div key={g.label}>
              <p className="border-b border-slate-100 bg-slate-50 px-2 py-1 text-xs font-semibold text-slate-500">
                {g.label}（{g.rows.length}）
              </p>
              {g.rows.map((s) => (
                <label
                  key={s.siteId}
                  className="flex cursor-pointer items-baseline gap-2 border-b border-slate-100 px-2 py-1.5 text-[13px] text-slate-900 transition-all duration-150 ease-in-out hover:bg-slate-50"
                >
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
                    {s.titles.length > 0 && (
                      <span className="ml-2 text-[11px] text-slate-500">
                        「{s.titles.map((t) => t.label).join("」「")}」に紐づき済み
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-[11px] tabular-nums text-slate-500">
                    {s.lastWorkDate ? `最終配置 ${s.lastWorkDate.replaceAll("-", "/")}` : "配置なし"}
                  </span>
                </label>
              ))}
            </div>
          ))}
        </div>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex justify-end gap-2">
        <button type="button" className={BTN} onClick={onClose}>
          やめる
        </button>
        <button type="button" className={PRIMARY} disabled={pending || chosen.length === 0} onClick={submit}>
          {pending ? "保存中…" : chosen.length === 0 ? "現場を選んでください" : `${chosen.length} 現場を追加`}
        </button>
      </div>
    </div>
  );
}
