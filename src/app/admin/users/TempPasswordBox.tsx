// 仮パスワードを一度だけ見せる帯（2026-12-16）。
// 🔴 閉じたら二度と出せない（どこにも保存していない）。忘れたら再発行する。
"use client";

export function TempPasswordBox({
  email,
  tempPassword,
  onClose,
}: {
  email: string;
  tempPassword: string;
  onClose: () => void;
}) {
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-[13px] leading-snug text-amber-900">
      <div className="font-semibold">仮パスワード（この画面を閉じると二度と表示できません）</div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="t-meta text-amber-800">{email}</span>
        <code className="rounded border border-amber-300 bg-white px-2 py-0.5 font-mono text-[15px] tracking-wider text-slate-900 select-all">
          {tempPassword}
        </code>
      </div>
      <div className="t-meta mt-1 text-amber-800">
        本人に口頭か紙で伝えてください。最初のログインで本人のパスワードに変えてもらいます。
      </div>
      <button
        type="button"
        onClick={onClose}
        className="t-meta mt-2 rounded border border-amber-400 bg-white px-2 py-0.5 text-amber-900 transition-all duration-150 ease-in-out hover:bg-amber-100"
      >
        伝えたので閉じる
      </button>
    </div>
  );
}
