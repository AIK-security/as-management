// ユーザーの追加（2026-12-16）。ボタンを押すと、その場に入力欄が開く。
"use client";

import { useState } from "react";
import { createUser } from "./actions";
import { callAction } from "@/lib/action-call";
import { FIELD, Field, Notice } from "@/components/masters/FormBits";
import { TempPasswordBox } from "./TempPasswordBox";

export function AddUserForm() {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState("office");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ email: string; tempPassword: string } | null>(null);

  if (issued) {
    return (
      <div className="w-full max-w-xl">
        <TempPasswordBox {...issued} onClose={() => setIssued(null)} />
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="h-9 rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white transition-all duration-150 ease-in-out hover:bg-indigo-700"
      >
        ユーザーを追加
      </button>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const r = await callAction(() => createUser({ email, displayName, role }));
    setPending(false);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    setEmail("");
    setDisplayName("");
    setRole("office");
    setOpen(false);
    setIssued({ email: r.email, tempPassword: r.tempPassword });
  }

  return (
    <form
      onSubmit={submit}
      className="flex w-full max-w-2xl flex-col gap-2 rounded-lg border border-slate-200 bg-white p-3 shadow-sm"
    >
      {error && <Notice kind="error">{error}</Notice>}
      <div className="grid grid-cols-[1fr_10rem_8rem] gap-2">
        <Field label="メールアドレス">
          <input
            type="email"
            required
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={FIELD}
          />
        </Field>
        <Field label="名前" hint="画面に出る名前">
          <input
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className={FIELD}
          />
        </Field>
        <Field label="ロール">
          <select value={role} onChange={(e) => setRole(e.target.value)} className={FIELD}>
            <option value="office">事務</option>
            <option value="control">管制</option>
            <option value="admin">管理者</option>
          </select>
        </Field>
      </div>
      <p className="t-meta text-slate-500">
        事務＝配置は見るだけ・出力と単価の閲覧／管制＝配置とマスタの編集／管理者＝すべて＋ユーザー管理
      </p>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
          className="h-9 rounded-md border border-slate-300 px-3 text-sm text-slate-600 transition-all duration-150 ease-in-out hover:bg-slate-100"
        >
          やめる
        </button>
        <button
          type="submit"
          disabled={pending}
          className="h-9 rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white transition-all duration-150 ease-in-out hover:bg-indigo-700 disabled:opacity-50"
        >
          {pending ? "追加中…" : "追加して仮パスワードを発行"}
        </button>
      </div>
    </form>
  );
}
