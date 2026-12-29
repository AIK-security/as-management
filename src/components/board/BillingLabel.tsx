// 現場に紐づいた請求先の作業所名（2026-12-28）。長ければ切り、カーソルを合わせると担当者・工事件名まで全部出る。
// 🔴 「ほか1件」は切らない。切れると、請求先が1つだけの現場に見えてしまう。
import type { SiteBillingLabel } from "@/lib/types";

export function BillingLabel({
  billing,
  className = "",
}: {
  billing: SiteBillingLabel | null;
  className?: string;
}) {
  if (!billing) return null;
  return (
    <span className={`flex min-w-0 items-baseline gap-1 text-slate-500 ${className}`} title={billing.detail}>
      <span className="truncate">{billing.name}</span>
      {billing.others > 0 && <span className="shrink-0">ほか{billing.others}件</span>}
    </span>
  );
}
