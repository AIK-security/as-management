// ユーザー管理（2026-12-16）。管理者だけが開ける。
//
// 要件：requirements.md §3「admin＝全機能＋ユーザー管理」。
// それまではダッシュボードで作り、SQL でロールを付けていた（README §5）。
// 事務（西牧さん）を迎えるのにあわせ、画面から足せるようにした。
//
// 🔴 一覧は Auth（メール・最終ログイン）と profiles（名前・ロール・状態）を合わせて作る。
//   Auth の一覧は service_role でしか取れない。profiles は管理者の RLS で全件読める。
//   profile が無い人（ダッシュボードで作っただけ・ロール未割当）も出す ─ ここでロールを付けられる。
import { requireRole, roleLabel, type Role } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PERMISSIONS, type Permission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { MasterTable, Td, Th } from "@/components/masters/MasterFrame";
import { AddUserForm } from "./AddUserForm";
import { UserPermissions } from "./UserPermissions";
import { UserRoleSelect } from "./UserRoleSelect";
import { UserRowActions } from "./UserRowActions";

export const metadata = { title: "ユーザー管理 | AS 管制" };

type ProfileRow = {
  id: string;
  role: Role;
  display_name: string | null;
  is_active: boolean;
  must_change_password: boolean;
};

const fmt = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

export default async function UsersPage() {
  const { user: me } = await requireRole("admin");

  const supabase = await createClient();
  const admin = createAdminClient();
  const [authRes, profRes, permRes, ownRes] = await Promise.all([
    // 🔴 1ページ1,000人まで。数人の組織なので足りる（超えたら次のページを取る形に直す）
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    supabase.from("profiles").select("id, role, display_name, is_active, must_change_password"),
    supabase.from("permissions").select("key, default_roles"),
    supabase.from("profile_permissions").select("profile_id, permission, allowed"),
  ]);
  if (authRes.error) throw new Error(`ユーザーの一覧を取れませんでした（${authRes.error.message}）`);
  if (profRes.error) throw new Error(`ロールの一覧を取れませんでした（${profRes.error.message}）`);

  if (permRes.error) throw new Error(`権限の一覧を取れませんでした（${permRes.error.message}）`);
  if (ownRes.error) throw new Error(`個人の権限を取れませんでした（${ownRes.error.message}）`);

  // ロールの初期値。DB にある権限だけを出す
  const defaults = new Map(
    (permRes.data as { key: Permission; default_roles: string[] }[]).map((p) => [p.key, p.default_roles]),
  );
  const own = new Map(
    (ownRes.data as { profile_id: string; permission: Permission; allowed: boolean }[]).map((o) => [
      `${o.profile_id}:${o.permission}`,
      o.allowed,
    ]),
  );
  const permissionsOf = (id: string, role: Role) =>
    PERMISSIONS.filter((p) => defaults.has(p.key)).map((p) => {
      const byRole = defaults.get(p.key)!.includes(role);
      return { ...p, byRole, allowed: own.get(`${id}:${p.key}`) ?? byRole };
    });

  const profiles = new Map((profRes.data as ProfileRow[]).map((p) => [p.id, p]));
  const rows = authRes.data.users
    .map((u) => ({
      id: u.id,
      email: u.email ?? "",
      lastSignIn: u.last_sign_in_at ?? null,
      profile: profiles.get(u.id) ?? null,
    }))
    // 使用中 → 停止中、その中は名前順
    .sort((a, b) => {
      const aa = a.profile?.is_active ? 0 : 1;
      const bb = b.profile?.is_active ? 0 : 1;
      if (aa !== bb) return aa - bb;
      return (a.profile?.display_name ?? a.email).localeCompare(b.profile?.display_name ?? b.email, "ja");
    });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold tracking-tight text-slate-900">ユーザー管理</h1>
          <p className="t-meta text-slate-500">
            追加・再発行すると仮パスワードを一度だけ表示します。本人に伝えてください（本人は最初のログインで自分のパスワードに変えます）。
          </p>
        </div>
        <AddUserForm />
      </div>

      <MasterTable
        head={
          <>
            <Th className="w-40">名前</Th>
            <Th className="w-64">メール</Th>
            <Th className="w-32">ロール</Th>
            <Th className="w-56">権限</Th>
            <Th className="w-28">状態</Th>
            <Th className="w-36">最終ログイン</Th>
            <Th>操作</Th>
          </>
        }
      >
        {rows.map((r) => {
          const p = r.profile;
          const isMe = r.id === me.id;
          return (
            <tr
              key={r.id}
              className={[
                "border-b border-slate-100 transition-all duration-150 ease-in-out hover:bg-slate-50",
                p && !p.is_active ? "text-slate-400" : "",
              ].join(" ")}
            >
              <Td>
                <span className="font-medium text-slate-900">{p?.display_name ?? "（未設定）"}</span>
                {isMe && <span className="t-meta ml-1.5 text-slate-400">（自分）</span>}
              </Td>
              <Td>{r.email}</Td>
              <Td>
                {isMe && p ? (
                  roleLabel[p.role]
                ) : (
                  <UserRoleSelect id={r.id} role={p?.role ?? null} displayName={p?.display_name ?? ""} />
                )}
              </Td>
              <Td>
                {!p ? (
                  <span className="text-slate-300">—</span>
                ) : p.role === "admin" ? (
                  <span className="text-slate-500">すべて</span>
                ) : (
                  // 🔴 key：保存やロール変更で中身が変わったら、開いた欄の下書きを作り直す
                  <UserPermissions
                    key={permissionsOf(r.id, p.role).map((x) => Number(x.allowed)).join("") + p.role}
                    id={r.id}
                    items={permissionsOf(r.id, p.role)}
                  />
                )}
              </Td>
              <Td>
                {!p ? (
                  <span className="text-amber-600">ログイン不可</span>
                ) : !p.is_active ? (
                  <span className="text-slate-500">停止中</span>
                ) : p.must_change_password ? (
                  <span className="text-amber-600">仮パスワード</span>
                ) : (
                  <span className="text-emerald-600">使用中</span>
                )}
              </Td>
              <Td className="font-mono text-[12px]">
                {r.lastSignIn ? fmt.format(new Date(r.lastSignIn)) : <span className="text-slate-300">—</span>}
              </Td>
              <Td>
                <UserRowActions
                  id={r.id}
                  isMe={isMe}
                  hasRole={p !== null}
                  displayName={p?.display_name ?? ""}
                  active={p?.is_active ?? false}
                />
              </Td>
            </tr>
          );
        })}
      </MasterTable>
    </>
  );
}
