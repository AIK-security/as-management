// パスワード変更のフォーム（2026-12-16）。
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { changePassword } from "./actions";
import { callAction } from "@/lib/action-call";
import { FIELD, Field, Notice } from "@/components/masters/FormBits";

export function ChangePasswordForm({ minLength, forced }: { minLength: number; forced: boolean }) {
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const r = await callAction(() => changePassword({ current, next, confirm }));
    setPending(false);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    setCurrent("");
    setNext("");
    setConfirm("");
    // 仮パスワードの人は、変えたらそのまま使い始められるように配置ボードへ
    if (forced) {
      router.replace("/board");
      router.refresh();
      return;
    }
    setDone(true);
  }

  return (
    <form onSubmit={submit} className="mt-3 flex flex-col gap-2.5">
      {error && <Notice kind="error">{error}</Notice>}
      {done && <Notice kind="ok">パスワードを変更しました。次回から新しいパスワードでログインしてください。</Notice>}

      <Field label={forced ? "今のパスワード（仮パスワード）" : "今のパスワード"}>
        <input
          type="password"
          required
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          className={FIELD}
        />
      </Field>
      <Field label="新しいパスワード" hint={`${minLength}文字以上`}>
        <input
          type="password"
          required
          minLength={minLength}
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          className={FIELD}
        />
      </Field>
      <Field label="新しいパスワード（確認）">
        <input
          type="password"
          required
          minLength={minLength}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className={FIELD}
        />
      </Field>

      <button
        type="submit"
        disabled={pending}
        className="mt-1 h-9 rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white transition-all duration-150 ease-in-out hover:bg-indigo-700 disabled:opacity-50"
      >
        {pending ? "変更中…" : "変更する"}
      </button>
    </form>
  );
}
