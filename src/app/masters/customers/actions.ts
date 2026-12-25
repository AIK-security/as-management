// 取引先マスタの書き込み（2026-09-09）。
//
// 🔴 認可は3枚重ね。ここは2枚目の関門。**Server Action は URL である。**
//   RLS 側は customers が 「取引先・現場を編集」の権限（20261223000000）。
//
// 🔴 担当コード（staff_code）は**任意**で unique（2026-11-16 に任意へ変更）。
//   べんり君（ShiftMax）で登録したときに振られるコードなので、新しい取引先は
//   稼働が始まるまでコードが無い。空欄は null で入れる（'' は DB の check で弾く）。
//   重複は**アプリ側で止めて日本語で言う**。
//   コードが無いあいだは引き渡し（18列）で止まる（src/lib/handoff.ts）。
"use server";

import { refresh } from "next/cache";
import { requirePermission } from "@/lib/auth";
import { toKatakana } from "@/lib/board-format";
import { createClient } from "@/lib/supabase/server";

export type ActionResult = { ok: true } | { ok: false; message: string };

/**
 * 作成系の戻り値。**作った行の id を返す。**
 *
 * 🔴 以前はここで `redirect()` していたが、Next 16 は Server Action の
 *   内部リダイレクトを「クライアント側の Promise の reject」で返すだけで、
 *   素の `onClick` から `await` している呼び出しには**どこにも届かない**
 *   （＝作成はできるのに画面が動かず、ボタンが固まる）。
 *   遷移は画面側が `useRouter()` で行う。詳細は `src/lib/action-call.ts`。
 */
export type CreatedResult = { ok: true; id: string } | { ok: false; message: string };

function toMessage(error: { code?: string; message: string }): string {
  if (error.code === "42501") return "この操作の権限がありません。";
  if (error.code === "23505") {
    return "同じ担当コードが既にあります。別の値にしてください。";
  }
  if (error.code === "23503") {
    // 請求先・工事件名（2026-12-24）。どちらが残っているかは制約の名前で分かる
    if (/billing_destinations|work_titles/.test(error.message)) {
      return "この取引先の請求先・工事件名が残っているため削除できません。先に「請求先」画面で消してください。";
    }
    return "この取引先の現場が残っているため削除できません。先に現場の取引先を付け替えてください。";
  }
  return `保存できませんでした（${error.message}）`;
}

/** 空文字は null にする。text 列に "" を入れると「空欄」と「未設定」が混ざる。 */
function orNull(v: string): string | null {
  const t = v.trim();
  return t === "" ? null : t;
}

export type CustomerInput = {
  id: string;
  staffCode: string;
  name: string;
  nameKana: string;
  contactName: string;
  billingNo: string;
  billingName: string;
  jurisdictionId: string;
  departmentId: string;
  /** A表の紙（2026-10-08） */
  aSheet: "tokyo" | "kanagawa";
};

export async function updateCustomer(input: CustomerInput): Promise<ActionResult> {
  await requirePermission("sites");

  if (!input.name.trim()) return { ok: false, message: "取引先名を入れてください。" };
  // 🔴 フリガナは必須（2026-12-25 柴山）。一覧が五十音順・あかさたなで畳むため、無いと「他」に入って探せない
  const nameKana = toKatakana(input.nameKana);
  if (!nameKana) return { ok: false, message: "フリガナを入れてください。" };

  const supabase = await createClient();
  const { error } = await supabase
    .from("customers")
    .update({
      staff_code: orNull(input.staffCode),
      name: input.name.trim(),
      name_kana: nameKana,
      contact_name: orNull(input.contactName),
      billing_no: orNull(input.billingNo),
      billing_name: orNull(input.billingName),
      // 管轄・部署は未設定を許す（customers は jurisdiction_id も nullable）
      jurisdiction_id: input.jurisdictionId || null,
      department_id: input.departmentId || null,
      a_sheet: input.aSheet === "kanagawa" ? "kanagawa" : "tokyo",
    })
    .eq("id", input.id);
  if (error) return { ok: false, message: toMessage(error) };

  refresh();
  return { ok: true };
}

/**
 * 取引先を消す。
 *
 * 🔴 現場（sites.customer_id）から参照されていると DB が拒む（cascade 無し）。
 *   取引先を消して現場が道連れになるほうが、はるかに害が大きい。
 *   → 画面側では先に現場の件数を出し、押す前に分かるようにしてある。
 */
export async function deleteCustomer(input: { id: string }): Promise<ActionResult> {
  await requirePermission("sites");

  const supabase = await createClient();
  const { error } = await supabase.from("customers").delete().eq("id", input.id);
  if (error) return { ok: false, message: toMessage(error) };

  refresh();
  return { ok: true };
}

// ─────────────────────────────────────────────────────────
// 取引先を新しく作る（2026-09-09）
//
// ⚠️ 2026-09-07 に「配置ボードでは取引先を新規作成しない」と決めている。
//   理由は ShiftMax 由来のマスタで、請求（第2弾）の突き合わせに使うため
//   勝手に増やすと合わなくなること。**その判断はここでも生きている。**
//   ただし配置の途中で勝手に増えるのと、**マスタ画面で意図して足す**のは別。
//   → 入口はマスタ側にだけ置く。配置ボードからは今までどおり作れない。
//
// 🔴 担当コードは ShiftMax の実質キー。ここで採番規則は決めない
//   （実データ取込の段で、既存603件と衝突しない採番を決める）。
// ─────────────────────────────────────────────────────────
export async function createCustomer(input: {
  name: string;
  staffCode: string;
  nameKana: string;
  contactName: string;
}): Promise<CreatedResult> {
  await requirePermission("sites");

  const name = input.name.trim();
  if (!name) return { ok: false, message: "取引先名を入れてください。" };
  const nameKana = toKatakana(input.nameKana);
  if (!nameKana) return { ok: false, message: "フリガナを入れてください。" };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customers")
    .insert({
      name,
      staff_code: orNull(input.staffCode),
      name_kana: nameKana,
      contact_name: orNull(input.contactName),
    })
    .select("id")
    .single();
  if (error) return { ok: false, message: toMessage(error) };

  refresh();
  return { ok: true, id: data.id as string };
}
