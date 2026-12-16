// パスワードの決まりと仮パスワードの作り方（2026-12-16）。
import "server-only";
import { randomInt } from "node:crypto";

/** 本人が決めるパスワードの最小文字数。Supabase の既定（6）より厳しくする。 */
export const PASSWORD_MIN_LENGTH = 8;

/**
 * 仮パスワードを作る（12文字）。
 * 🔴 読み間違えやすい文字（0/O・1/l/I）を除く。口頭や紙で伝えるため。
 * 🔴 Math.random ではなく crypto の乱数を使う。
 */
export function generateTempPassword(length = 12): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  let s = "";
  for (let i = 0; i < length; i++) s += chars[randomInt(chars.length)];
  return s;
}
