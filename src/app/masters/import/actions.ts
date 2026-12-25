// ShiftMax マスタの取込（書き込み側）。2026-09-14 追加。
//
// 🔴 方針（2026-09-14 決定）：**新規は作る。既存は ShiftMax 由来の列だけ更新する。**
//   新システムが独自に持っているもの ─ 連絡先・資格・NG・協力会社の隊員・
//   隊員の所属会社 ─ は**一切触らない**。
//   ShiftMax が正である間は、何度でも取り直せる状態を保つのが狙い。
//
// 🔴 2026-10-02：勤務マスターは現場ではなく `duty_codes`（〈取引先×区分〉→ 警備先番号）へ入れる。
//   現場は実データから起こした一覧で入れ、**新しい現場だけ足す（既存には触らない）**。
//   現場コードは DB が振るため、流し直しても番号が付け替わらない。
//
// 🔴 認可は3枚重ねの2枚目。Server Action は URL なので、ここでも必ず見る。
"use server";

import { refresh } from "next/cache";
import { requirePermission } from "@/lib/auth";
import { fetchAll } from "@/lib/fetch-all";
import { createClient } from "@/lib/supabase/server";
import type {
  CustomerImportRow,
  DutyImportRow,
  GuardImportRow,
  MasterKind,
  SiteImportRow,
} from "@/lib/master-import";

export type ImportResult =
  | {
      ok: true;
      kind: MasterKind;
      created: number;
      updated: number;
      /** 既にあったため触らなかった件数（現場一覧のみ） */
      skipped: number;
      /** 新しく作った管轄・部署 */
      newJurisdictions: string[];
      newDepartments: string[];
      /** 🔴 コード無しで先に作っていた取引先に、取込でコードを付けた（取引先名。2026-11-16） */
      linkedCustomers?: string[];
    }
  | { ok: false; message: string };

type Supa = Awaited<ReturnType<typeof createClient>>;

function toMessage(error: { code?: string; message: string }): string {
  if (error.code === "42501") return "この操作の権限がありません。";
  if (error.code === "23505") return `同じコードの行が重複しています（${error.message}）`;
  // 🔴 コードも出す。2026-09-17 に勤務マスターの1回目が落ちたとき、
  //   メッセージが残っておらず原因を追えなかった。診断の手がかりを画面に残す。
  return `取り込めませんでした（${error.code ?? "?"}: ${error.message}）`;
}

/** 1回の書き込みで送る行数。1,593 行を4回に割る程度。 */
const CHUNK = 500;

function chunk<T>(rows: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/**
 * コード → id の対応表を作る。
 *
 * 🔴 **必ず範囲を送って全件取る。** PostgREST は既定で 1,000 行しか返さないため、
 *   素直に `select()` すると勤務マスター1,593件のうち**後ろが黙って落ちる**
 *   ＝ 既存の現場が「新規」と判定され、コードの重複で取込が丸ごと失敗する。
 * 🔴 **order も必ず付ける**（2026-10-09）。順序が決まっていないとページの境目で
 *   行が重複・欠落する（`src/lib/fetch-all.ts` と同じ理由）。この節の範囲取得4か所すべて。
 */
async function codeToId(supabase: Supa, table: string, col: string) {
  const map = new Map<string, string>();
  const size = 1000;
  for (let from = 0; ; from += size) {
    const { data, error } = await supabase
      .from(table)
      .select(`id, ${col}`)
      .order("id")
      .range(from, from + size - 1);
    if (error) return { ok: false as const, message: toMessage(error) };
    // 🔴 列名を変数で渡すため、supabase-js の型パーサが select 文字列を読めない。
    //   ここだけ unknown 経由で受ける（返る形は id と code の2列で確定している）
    for (const r of (data ?? []) as unknown as Record<string, string>[]) {
      if (r[col]) map.set(r[col], r.id);
    }
    if ((data?.length ?? 0) < size) break;
  }
  return { ok: true as const, map };
}

/**
 * 既存の隊員を `staff_code` から引く（id と **company_id** の両方）。
 *
 * 🔴 なぜ company_id まで読むのか（2026-09-17・実際に取り込んで発覚）
 *   更新は `upsert(..., { onConflict: "id" })` で行っているが、PostgREST の upsert は
 *   **INSERT ... ON CONFLICT DO UPDATE** であり、**まず INSERT が試みられる**。
 *   `ON CONFLICT` が拾うのは一意制約違反だけで、**NOT NULL 違反はその前に落ちる**。
 *   → `company_id`（NOT NULL）を省いて送ると、2回目の取込が
 *     `null value in column "company_id" ... violates not-null constraint` で必ず失敗する。
 *
 *   意図は「**ShiftMax 由来でない列は触らない**」ことなので、
 *   **いま入っている値をそのまま送り返す**。結果として上書きは起きない。
 */
async function guardsByStaffCode(supabase: Supa) {
  const map = new Map<string, { id: string; companyId: string }>();
  const size = 1000;
  for (let from = 0; ; from += size) {
    const { data, error } = await supabase
      .from("guards")
      .select("id, staff_code, company_id")
      .order("id")
      .range(from, from + size - 1);
    if (error) return { ok: false as const, message: toMessage(error) };
    for (const r of data ?? []) {
      if (r.staff_code) map.set(r.staff_code, { id: r.id, companyId: r.company_id });
    }
    if ((data?.length ?? 0) < size) break;
  }
  return { ok: true as const, map };
}

/**
 * 管轄・部署を、CSV に出てきたぶんだけ用意する。
 *
 * 🔴 自動で作る。CSV が**コードと名前の両方**を持っているため、
 *   先に人が登録しておかないと取り込めない作りにする理由が無い。
 */
async function ensureOrgs(
  supabase: Supa,
  jurisdictions: Map<string, string | null>,
  departments: Map<string, { name: string | null; jurisdictionCode: string | null }>,
) {
  const newJurisdictions: string[] = [];
  const newDepartments: string[] = [];

  const jm = await codeToId(supabase, "jurisdictions", "code");
  if (!jm.ok) return jm;

  const addJ = [...jurisdictions.entries()].filter(([code]) => !jm.map.has(code));
  if (addJ.length > 0) {
    const { data, error } = await supabase
      .from("jurisdictions")
      .insert(addJ.map(([code, name]) => ({ code, name: name ?? code })))
      .select("id, code");
    if (error) return { ok: false as const, message: toMessage(error) };
    for (const r of (data ?? []) as { id: string; code: string }[]) {
      jm.map.set(r.code, r.id);
      newJurisdictions.push(r.code);
    }
  }

  const dm = await codeToId(supabase, "departments", "code");
  if (!dm.ok) return dm;

  const addD = [...departments.entries()].filter(([code]) => !dm.map.has(code));
  const rows: { code: string; name: string; jurisdiction_id: string }[] = [];
  for (const [code, info] of addD) {
    // 🔴 部署は管轄にぶら下がる（`departments.jurisdiction_id` は NOT NULL）。
    //   管轄が分からない部署は**作らない**。その隊員・現場は部署なしで取り込む。
    const jid = info.jurisdictionCode ? jm.map.get(info.jurisdictionCode) : undefined;
    if (!jid) continue;
    rows.push({ code, name: info.name ?? code, jurisdiction_id: jid });
  }
  if (rows.length > 0) {
    const { data, error } = await supabase.from("departments").insert(rows).select("id, code");
    if (error) return { ok: false as const, message: toMessage(error) };
    for (const r of (data ?? []) as { id: string; code: string }[]) {
      dm.map.set(r.code, r.id);
      newDepartments.push(r.code);
    }
  }

  return {
    ok: true as const,
    jurisdiction: jm.map,
    department: dm.map,
    newJurisdictions,
    newDepartments,
  };
}

/** 取込1件ぶんの入力。画面側で解釈・検証を済ませたものを受け取る。 */
export type ImportInput =
  | { kind: "guards"; rows: GuardImportRow[] }
  | { kind: "duties"; rows: DutyImportRow[] }
  | { kind: "sites"; rows: SiteImportRow[] }
  | { kind: "customers"; rows: CustomerImportRow[] };

export async function importMaster(input: ImportInput): Promise<ImportResult> {
  await requirePermission("import");
  if (input.rows.length === 0) return { ok: false, message: "取り込む行がありません。" };

  const supabase = await createClient();

  // ─────────────────────────────────────────────────────
  // 勤務マスター（警備先番号の対応表）
  //   管轄・部署を持たない写しなので、組織の用意より前に済ませる。
  //   ShiftMax が正なので、警備先番号が同じなら丸ごと上書きする。
  // ─────────────────────────────────────────────────────
  if (input.kind === "duties") {
    // 🔴 duty_codes は id 列を持たない（主キーが警備先番号）。codeToId は使えない
    const existing = new Set<string>();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase
        .from("duty_codes")
        .select("guard_target_no")
        .order("guard_target_no")
        .range(from, from + 999);
      if (error) return { ok: false, message: toMessage(error) };
      for (const r of data ?? []) existing.add(r.guard_target_no);
      if ((data?.length ?? 0) < 1000) break;
    }
    for (const part of chunk(input.rows)) {
      const { error } = await supabase
        .from("duty_codes")
        .upsert(part, { onConflict: "guard_target_no" });
      if (error) return { ok: false, message: toMessage(error) };
    }
    const created = input.rows.filter((r) => !existing.has(r.guard_target_no)).length;
    refresh();
    return {
      ok: true,
      kind: "duties",
      created,
      updated: input.rows.length - created,
      skipped: 0,
      newJurisdictions: [],
      newDepartments: [],
    };
  }

  // ── 管轄・部署を先に揃える ──────────────────────────
  const jset = new Map<string, string | null>();
  const dset = new Map<string, { name: string | null; jurisdictionCode: string | null }>();
  for (const r of input.rows) {
    const jc = r.jurisdiction_code;
    if (jc) jset.set(jc, r.jurisdiction_name);
    if (r.department_code) {
      dset.set(r.department_code, { name: r.department_name, jurisdictionCode: jc ?? null });
    }
  }
  const orgs = await ensureOrgs(supabase, jset, dset);
  if (!orgs.ok) return orgs;

  const jid = (code: string | null) => (code ? (orgs.jurisdiction.get(code) ?? null) : null);
  const did = (code: string | null) => (code ? (orgs.department.get(code) ?? null) : null);

  const base = {
    newJurisdictions: orgs.newJurisdictions,
    newDepartments: orgs.newDepartments,
    skipped: 0,
  };

  // ─────────────────────────────────────────────────────
  // 隊員
  // ─────────────────────────────────────────────────────
  if (input.kind === "guards") {
    const existing = await guardsByStaffCode(supabase);
    if (!existing.ok) return existing;

    // 🔴 会社は ShiftMax に無い概念。社員マスターに載る隊員は全員自社。
    //   協力会社の隊員は新システムだけが持つ（`shiftmax-api-analysis.md` §7-1）。
    const { data: own, error: ownErr } = await supabase
      .from("companies")
      .select("id, name")
      .eq("kind", "own")
      .order("created_at", { ascending: true })
      .limit(1);
    if (ownErr) return { ok: false, message: toMessage(ownErr) };
    const ownId = (own ?? [])[0]?.id as string | undefined;
    if (!ownId) {
      return {
        ok: false,
        message: "自社の会社が登録されていません。先に会社マスタに自社を1件作ってください。",
      };
    }

    const missingJ = input.rows.find((r) => !jid(r.jurisdiction_code));
    if (missingJ) {
      return { ok: false, message: `管轄 ${missingJ.jurisdiction_code} を用意できませんでした。` };
    }

    // ShiftMax 由来の列だけを組み立てる（`company_id` はここに入れない）
    const shiftmaxCols = (r: GuardImportRow) => ({
      staff_code: r.staff_code,
      guard_no: r.guard_no,
      name: r.name,
      short_name: r.short_name,
      name_kana: r.name_kana,
      email: r.email,
      jurisdiction_id: jid(r.jurisdiction_code),
      department_id: did(r.department_code),
    });

    const news = input.rows.filter((r) => !existing.map.has(r.staff_code));
    const olds = input.rows.filter((r) => existing.map.has(r.staff_code));

    for (const part of chunk(news)) {
      // 🔴 新規だけ `company_id` を入れる。既存を上書きすると、
      //   手で協力会社に付け替えた隊員が自社へ戻ってしまう
      const { error } = await supabase
        .from("guards")
        .insert(part.map((r) => ({ ...shiftmaxCols(r), company_id: ownId })));
      if (error) return { ok: false, message: toMessage(error) };
    }
    for (const part of chunk(olds)) {
      const { error } = await supabase.from("guards").upsert(
        part.map((r) => {
          const cur = existing.map.get(r.staff_code) as { id: string; companyId: string };
          // 🔴 `company_id` は ShiftMax 由来ではないので**変えない**。
          //   ただし upsert は INSERT を試みるため、省くと NOT NULL 違反で落ちる。
          //   いまの値をそのまま戻すことで「触らない」を満たす（`guardsByStaffCode` の注記）。
          return { id: cur.id, company_id: cur.companyId, ...shiftmaxCols(r) };
        }),
        { onConflict: "id" },
      );
      if (error) return { ok: false, message: toMessage(error) };
    }

    refresh();
    return { ok: true, kind: "guards", created: news.length, updated: olds.length, ...base };
  }

  // ─────────────────────────────────────────────────────
  // 取引先
  // ─────────────────────────────────────────────────────
  if (input.kind === "customers") {
    const existing = await codeToId(supabase, "customers", "staff_code");
    if (!existing.ok) return existing;

    // 🔴 コード無しで先に作った取引先へ、コードを付ける（2026-11-16）。
    //   新しい取引先は管制がこのシステムで先に作り、べんり君で登録されてからコードが振られる。
    //   コードで突き合わせるだけだと、取り込んだときに**同じ取引先が2件**になる。
    //   名前が完全に一致し、コード無しの候補が**1件だけ**のときに限って付ける
    //   （2件以上は取り違えるので、新しい取引先として入れて人に直してもらう）。
    const codeless = await supabase.from("customers").select("id, name").is("staff_code", null);
    if (codeless.error) return { ok: false, message: toMessage(codeless.error) };
    const codelessByName = new Map<string, string[]>();
    for (const c of codeless.data ?? []) {
      const key = c.name.trim();
      codelessByName.set(key, [...(codelessByName.get(key) ?? []), c.id]);
    }
    const linkTo = new Map<string, string>(); // staff_code → 既存の取引先 id
    for (const r of input.rows) {
      if (existing.map.has(r.staff_code)) continue;
      const ids = codelessByName.get(r.name.trim()) ?? [];
      if (ids.length === 1) linkTo.set(r.staff_code, ids[0]);
    }

    const toRow = (r: (typeof input.rows)[number]) => ({
      staff_code: r.staff_code,
      name: r.name,
      name_kana: r.name_kana ?? knownKana.get(r.staff_code) ?? null,
      contact_name: r.contact_name,
      billing_no: r.billing_no,
      billing_name: r.billing_name,
      jurisdiction_id: jid(r.jurisdiction_code),
      department_id: did(r.department_code),
    });

    // 先にコードを付ける（件数は少ない＝1件ずつでよい）。付けたあとは下の upsert が「更新」として扱う
    const linkedCustomers: string[] = [];
    for (const [code, id] of linkTo) {
      const { error } = await supabase.from("customers").update({ staff_code: code }).eq("id", id);
      if (error) return { ok: false, message: toMessage(error) };
      linkedCustomers.push(input.rows.find((r) => r.staff_code === code)?.name ?? code);
    }

    // 🔴 CSV のフリガナが空のときは、画面で入れたフリガナを残す（2026-12-25）。
    //   空のまま upsert すると、手で埋めたものが取り込むたびに消える。
    //   コードを付けた直後の取引先も拾えるよう、上の処理のあとに読む
    const knownKana = new Map<string, string>();
    const kana = await fetchAll<{ staff_code: string; name_kana: string }>((from, to) =>
      supabase
        .from("customers")
        .select("staff_code, name_kana")
        .not("staff_code", "is", null)
        .not("name_kana", "is", null)
        .order("id")
        .range(from, to),
    );
    if (kana.error) return { ok: false, message: toMessage(kana.error) };
    for (const c of kana.data) knownKana.set(c.staff_code, c.name_kana);

    for (const part of chunk(input.rows.map(toRow))) {
      const { error } = await supabase
        .from("customers")
        .upsert(part, { onConflict: "staff_code" });
      if (error) return { ok: false, message: toMessage(error) };
    }

    const created = input.rows.filter(
      (r) => !existing.map.has(r.staff_code) && !linkTo.has(r.staff_code),
    ).length;
    refresh();
    return {
      ok: true,
      kind: "customers",
      created,
      updated: input.rows.length - created,
      linkedCustomers,
      ...base,
    };
  }

  // ─────────────────────────────────────────────────────
  // 現場一覧
  //
  // 🔴 **新しい現場だけ足す。既存の現場には触らない。**
  //   現場は取込のあと管制が画面で直していく（住所・略称・資格など）。
  //   一覧を流し直すたびに上書きすると、その手直しが消える。
  //   突き合わせは〈現場名 × 取引先〉（同じ駅名に別の元請けが入る ─ 10/2 確認）。
  // ─────────────────────────────────────────────────────
  const customers = await codeToId(supabase, "customers", "staff_code");
  if (!customers.ok) return customers;

  // 🔴 担当コードがあるのに取引先が引けない行があれば、**丸ごと止める**。
  //   取引先なしで作ってしまうと、あとで取引先を入れて流し直したとき
  //   〈現場名 × 取引先〉が一致せず、同じ現場がもう1件できる。
  const unresolved = input.rows.filter(
    (r) => r.customer_staff_code && !customers.map.has(r.customer_staff_code),
  );
  if (unresolved.length > 0) {
    return {
      ok: false,
      message: `${unresolved.length.toLocaleString()} 件の現場で、担当コードに対応する取引先が見つかりません（例：${unresolved[0].customer_staff_code}）。先に得意先マスターを取り込んでください。`,
    };
  }

  const missingJ = input.rows.find((r) => !jid(r.jurisdiction_code));
  if (missingJ) {
    return { ok: false, message: `管轄 ${missingJ.jurisdiction_code} を用意できませんでした。` };
  }

  const keyOf = (name: string, customerId: string | null) => `${name}\u0000${customerId ?? ""}`;
  const existing = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("sites")
      .select("name, customer_id")
      .order("id")
      .range(from, from + 999);
    if (error) return { ok: false, message: toMessage(error) };
    for (const r of data ?? []) existing.add(keyOf(r.name, r.customer_id));
    if ((data?.length ?? 0) < 1000) break;
  }

  const customerIdOf = (r: SiteImportRow) =>
    r.customer_staff_code ? (customers.map.get(r.customer_staff_code) as string) : null;
  const news = input.rows.filter((r) => !existing.has(keyOf(r.name, customerIdOf(r))));

  for (const part of chunk(news)) {
    // site_code は送らない（DB が AS0001〜 を振る）
    const { error } = await supabase.from("sites").insert(
      part.map((r) => ({
        name: r.name,
        short_name: r.short_name,
        name_kana: r.name_kana,
        address: r.address,
        plan_start_h: r.plan_start_h,
        plan_start_m: r.plan_start_m,
        plan_end_h: r.plan_end_h,
        plan_end_m: r.plan_end_m,
        plan_break: r.plan_break,
        has_plan: r.has_plan,
        customer_id: customerIdOf(r),
        customer_code: r.customer_code,
        customer_no: r.customer_no,
        billing_no: r.billing_no,
        jurisdiction_id: jid(r.jurisdiction_code),
        department_id: did(r.department_code),
      })),
    );
    if (error) return { ok: false, message: toMessage(error) };
  }

  refresh();
  return {
    ok: true,
    kind: "sites",
    created: news.length,
    updated: 0,
    skipped: input.rows.length - news.length,
    newJurisdictions: orgs.newJurisdictions,
    newDepartments: orgs.newDepartments,
  };
}
