// 管理者向け画面の共通枠（2026-12-16）。マスタと同じ余白。
// 🔴 関門は各ページの requireRole("admin")。layout だけに認可を預けない（AppShell のコメント参照）。
import { AppShell } from "@/components/AppShell";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppShell>
      <main className="flex min-h-0 flex-1 flex-col gap-3 p-4">{children}</main>
    </AppShell>
  );
}
