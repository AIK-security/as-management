// 配置ボードの D&D（段2-③・2026-09-03）。
//
// 🔴 この画面がやることは1つ ──「誰をどの枠に置くか」を最小操作で変える。
//   現行のべんり君（Excel）は既に D&D で、管制は1日 約150枚のプレートを動かす
//   （screen-design.md §2-1）。**遅い・重い・戻るなら使われない。**
//
// 🔴 止めるのは重複だけ。あとは警告（screen-design.md §2-5）。
//   NG も資格不足も人数超過も**置ける**。保存を拒むのは DB の EXCLUDE 制約
//   （確定済みどうしの時間帯の重なり）に触れたときだけ。
//   「正しさを強制する画面」は現場に嫌われ、AIK assign の再現になる。
//
// 🔴 なぜ楽観更新（useOptimistic）なのか
//   置いた結果が出るまでサーバ往復を待つと、150回の操作すべてに待ちが挟まる。
//   先に画面を動かし、結果が返ったら**サーバの値で上書きする**。
//   失敗したら勝手に元へ戻る ─ これが「プレートが戻る」の実装（§2-5）。
//
// 🔴 楽観更新中の警告（NG・資格・経験）はサーバ再取得まで古いままになる。
//   これは承知のうえ。**判定をクライアントにも書くと、規則が二か所になる**。
//   ずれるのは1秒未満で、置けたか置けなかったかは色で分かる。
"use client";

import Link from "next/link";
import { Fragment, useOptimistic, useRef, useState, useTransition } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { Plate, PoolPlate, DraggablePoolPlate } from "@/components/board/Plate";
import { ShiftRowCard } from "@/components/board/ShiftRowCard";
import { ShiftEditDialog } from "@/components/board/ShiftEditDialog";
import {
  DUTY_TIME_MISSING_PLATE,
  DutyTimeDialog,
  DutyTimeNote,
  type DutyTimeDialogTarget,
} from "@/components/board/DutyTimeDialog";
import { ReorderSitesDialog } from "@/components/board/ReorderSitesDialog";
import { PoolPane } from "@/components/board/BoardPanes";
import { PaneHeading } from "@/components/board/PaneHeading";
import { useBoardKeys } from "@/components/board/useBoardKeys";
import {
  moveAssignment,
  placeGuard,
  setAssignmentRole,
  setAssignmentJobType,
  setAssignmentOnsiteCancelled,
  deleteShift,
  setShiftCancelled,
  setShiftStatus,
  unplaceAssignment,
  placeOffFromBoard,
  removeOffFromBoard,
  setDutyTime,
  type ActionResult,
} from "@/app/board/actions";
import type {
  AssignmentRole,
  GuardView,
  JobType,
  OffBox,
  OffKind,
  PlateView,
  ShiftRow,
} from "@/lib/types";
import { compareByKana, groupConsecutive, kanaRow } from "@/lib/board-format";
import { TIMED_OFF_KINDS } from "@/lib/duty-time";
import { callAction } from "@/lib/action-call";

// ─────────────────────────────────────────────────────────
// 楽観更新
// ─────────────────────────────────────────────────────────

type BoardState = { rows: ShiftRow[]; pool: GuardView[]; offBoxes: OffBox[] };

type Move =
  /** プール → 枠 */
  | { type: "place"; guardId: string; toShiftId: string }
  /** 枠 → 別の枠 */
  | { type: "move"; assignmentId: string; toShiftId: string }
  /** 枠 → プール */
  | { type: "unplace"; assignmentId: string }
  /** 隊長の付け外し */
  | { type: "role"; assignmentId: string; role: AssignmentRole }
  /** 職種（K・R・D）の付け外し（2026-10-08） */
  | { type: "job"; assignmentId: string; jobType: JobType | null }
  /** その人だけ現着中止（2026-10-08） */
  | { type: "onsiteCancel"; assignmentId: string; cancelled: boolean }
  | { type: "status"; shiftId: string; status: "draft" | "confirmed" }
  /** 枠の中止／取り消し（2026-09-07） */
  | { type: "cancel"; shiftId: string; cancelled: boolean }
  /** 枠そのものを消す（2026-09-07） */
  | { type: "deleteShift"; shiftId: string }
  /** プール → 休みの箱（2026-11-30） */
  | { type: "off"; guardId: string; offKind: OffKind }
  /** 休みの箱 → 別の休みの箱 */
  | { type: "offMove"; assignmentId: string; offKind: OffKind }
  /** 休みの箱 → プール */
  | { type: "unoff"; assignmentId: string };

/**
 * 🔴 プールの並びはサーバと同じ規則で戻す（フリガナ順・board.ts の compareByKana）。
 *   ここを合わせておかないと、外した瞬間に別の位置へ現れて目で追えなくなる。
 *   🔴 2026-11-17 に直した。サーバは 10/5 からフリガナ順なのに、ここが個人コード順のまま残っていて、
 *   外した直後だけプール全体が個人コード順に並び替わっていた
 */
function sortPool(pool: GuardView[]): GuardView[] {
  return [...pool].sort((a, b) => compareByKana(a.guard, b.guard));
}

/**
 * 🔴 下の reduceBoard は rows と pool しか返さない（休みの箱ができる前に書いたもの）。
 *   休みの箱を落とさないよう、ここで包んで offBoxes を引き継ぐ
 */
function reduce(state: BoardState, move: Move): BoardState {
  switch (move.type) {
    case "off": {
      const view = state.pool.find((v) => v.guard.id === move.guardId);
      if (!view) return state;
      return {
        ...state,
        pool: state.pool.filter((v) => v.guard.id !== move.guardId),
        offBoxes: state.offBoxes.map((b) =>
          b.offKind === move.offKind
            ? { ...b, entries: [...b.entries, { assignmentId: `optimistic:off:${move.guardId}`, view, time: null }] }
            : b,
        ),
      };
    }
    case "offMove": {
      const entry = state.offBoxes
        .flatMap((b) => b.entries)
        .find((e) => e.assignmentId === move.assignmentId);
      if (!entry) return state;
      return {
        ...state,
        offBoxes: state.offBoxes.map((b) => ({
          ...b,
          entries:
            b.offKind === move.offKind
              ? [...b.entries.filter((e) => e !== entry), entry]
              : b.entries.filter((e) => e !== entry),
        })),
      };
    }
    case "unoff": {
      const entry = state.offBoxes
        .flatMap((b) => b.entries)
        .find((e) => e.assignmentId === move.assignmentId);
      if (!entry) return state;
      return {
        ...state,
        pool: sortPool([...state.pool, entry.view]),
        offBoxes: state.offBoxes.map((b) => ({
          ...b,
          entries: b.entries.filter((e) => e.assignmentId !== move.assignmentId),
        })),
      };
    }
    default:
      return { ...reduceBoard(state, move), offBoxes: state.offBoxes };
  }
}

function reduceBoard(
  state: BoardState,
  move: Exclude<Move, { type: "off" | "offMove" | "unoff" }>,
): { rows: ShiftRow[]; pool: GuardView[] } {
  switch (move.type) {
    case "place": {
      const view = state.pool.find((v) => v.guard.id === move.guardId);
      if (!view) return state;
      // 🔴 仮の id。サーバから本物が返るまでの間だけ生きる。
      //   `optimistic:` を接頭辞にしておくと、万一これが残っていても
      //   見た人が「返ってきていない」と分かる
      const plate: PlateView = {
        assignmentId: `optimistic:${move.guardId}`,
        guard: view.guard,
        qualLabels: view.qualLabels,
        role: "member",
        jobType: null,
        jobQualMissing: false,
        onsiteCancelled: false,
        // 経験・NG はサーバでしか分からない。再取得で正しい値に置き換わる
        experienced: false,
        ngReasons: [],
        isPartner: view.isPartner,
        isOtherJurisdiction: false,
      };
      return {
        pool: state.pool.filter((v) => v.guard.id !== move.guardId),
        rows: state.rows.map((r) =>
          r.shift.id === move.toShiftId ? { ...r, plates: [...r.plates, plate] } : r,
        ),
      };
    }

    case "move": {
      const plate = state.rows
        .flatMap((r) => r.plates)
        .find((p) => p.assignmentId === move.assignmentId);
      if (!plate) return state;
      return {
        pool: state.pool,
        rows: state.rows.map((r) => {
          if (r.shift.id === move.toShiftId) {
            return { ...r, plates: [...r.plates.filter((p) => p !== plate), plate] };
          }
          return { ...r, plates: r.plates.filter((p) => p.assignmentId !== move.assignmentId) };
        }),
      };
    }

    case "unplace": {
      const plate = state.rows
        .flatMap((r) => r.plates)
        .find((p) => p.assignmentId === move.assignmentId);
      if (!plate) return state;
      return {
        pool: sortPool([
          ...state.pool,
          { guard: plate.guard, qualLabels: plate.qualLabels, isPartner: plate.isPartner },
        ]),
        rows: state.rows.map((r) => ({
          ...r,
          plates: r.plates.filter((p) => p.assignmentId !== move.assignmentId),
        })),
      };
    }

    // 🔴 隊長は枠に1人とは限らない（複数人置ける）。ここで他を降ろさない。
    //   「1枠1人」という規則は管制に確認していない（requirements.md §8-7）。
    //   確かめていない規則を画面が勝手に強制すると、直すのは現場ではなくこちらになる。
    case "role":
      return {
        pool: state.pool,
        rows: state.rows.map((r) => ({
          ...r,
          plates: r.plates.map((p) =>
            p.assignmentId === move.assignmentId ? { ...p, role: move.role } : p,
          ),
        })),
      };

    // 🔴 資格が足りるか（jobQualMissing）はサーバでしか分からない。再取得で正しい値になる
    case "job":
      return {
        pool: state.pool,
        rows: state.rows.map((r) => ({
          ...r,
          plates: r.plates.map((p) =>
            p.assignmentId === move.assignmentId ? { ...p, jobType: move.jobType } : p,
          ),
        })),
      };

    case "onsiteCancel":
      return {
        pool: state.pool,
        rows: state.rows.map((r) => ({
          ...r,
          plates: r.plates.map((p) =>
            p.assignmentId === move.assignmentId ? { ...p, onsiteCancelled: move.cancelled } : p,
          ),
        })),
      };

    case "status":
      return {
        pool: state.pool,
        rows: state.rows.map((r) =>
          r.shift.id === move.shiftId ? { ...r, shift: { ...r.shift, status: move.status } } : r,
        ),
      };
    case "cancel":
      // 🔴 配置（plates）はそのまま。中止でも「誰を入れていたか」は残す。
      //   サーバ側も消していない（actions.ts の setShiftCancelled）。
      return {
        pool: state.pool,
        rows: state.rows.map((r) =>
          r.shift.id === move.shiftId
            ? {
                ...r,
                shift: {
                  ...r.shift,
                  // 楽観更新なので時刻の中身は使わない。null かどうかだけを見ている
                  cancelled_at: move.cancelled ? new Date().toISOString() : null,
                },
              }
            : r,
        ),
      };
    case "deleteShift": {
      // 🔴 枠に居た隊員はプールへ戻す。消えたまま画面から居なくなると、
      //   その人が空いていることに気づけない（サーバ側は cascade で
      //   assignments が消え、次の取得でプールに現れる）。
      const gone = state.rows.find((r) => r.shift.id === move.shiftId);
      const back: GuardView[] = (gone?.plates ?? []).map((p) => ({
        guard: p.guard,
        qualLabels: p.qualLabels,
        isPartner: p.isPartner,
      }));
      return {
        pool: sortPool([...state.pool, ...back]),
        rows: state.rows.filter((r) => r.shift.id !== move.shiftId),
      };
    }
  }
}

// ─────────────────────────────────────────────────────────
// 氏名検索（プールと盤面で同じ判定を使う）
// ─────────────────────────────────────────────────────────
function matchesGuardQuery(guard: { name: string; short_name: string }, query: string): boolean {
  return `${guard.name}${guard.short_name}`.includes(query);
}

/** 検索で見つけた名札の枠まで動かす。カードの id は ShiftRowCard が振る */
function scrollToShift(shiftId: string) {
  document
    .getElementById(`shift-${shiftId}`)
    ?.scrollIntoView({ block: "center", behavior: "smooth" });
}

// ─────────────────────────────────────────────────────────
// プールのドロップ先
//
// 🔴 「外す」は D&D で1操作（§2-7）。プールのどこへ落としても外れる。
//   ゴミ箱アイコンのような小さな的にしない
// 🔴 shrink-0 を外さない（2026-11-16・赤尾さんの指摘）。
//   親（PoolPane）は縦の flex で、min-h-full だけだと欄の高さまで縮む。
//   中身ははみ出して見えるが、落とし先の枠は欄1つ分しかなく、
//   プールを下へスクロールした位置で離すと「戻せない」。週表の PoolBody も同じ
// ─────────────────────────────────────────────────────────
function PoolDropArea({ children }: { children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: "pool", data: { type: "pool" } });
  return (
    <div
      ref={setNodeRef}
      className={[
        "min-h-full shrink-0 transition-all duration-150 ease-in-out",
        isOver ? "bg-indigo-50 ring-2 ring-indigo-500 ring-inset" : "",
      ].join(" ")}
    >
      {children}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 休みの箱（有給・内勤・会欠・2026-11-30・赤尾さんの要望④）
//
// 🔴 箱はプール（＝「外す」の落とし先）の中にある。pointerWithin は両方を返すので、
//   箱に乗っているときは箱だけを返す。順番任せにすると、箱に落としたのに「外す」になりうる
// 🔴 箱はプールの上（検索欄の下）に置く。250名のプールの下に置くと、
//   ドラッグしたまま一番下までスクロールさせることになる
// ─────────────────────────────────────────────────────────
const OFF_BOX_PREFIX = "offbox:";

const boardCollision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  const box = hits.find((h) => String(h.id).startsWith(OFF_BOX_PREFIX));
  return box ? [box] : hits;
};

function OffBoxDropArea({
  box,
  editable,
  onEditTime,
}: {
  box: OffBox;
  editable: boolean;
  onEditTime: (entry: OffBox["entries"][number], offKind: OffKind) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `${OFF_BOX_PREFIX}${box.offKind}`,
    data: { type: "offBox", offKind: box.offKind },
    disabled: !editable,
  });
  return (
    <div
      ref={setNodeRef}
      className={[
        "min-h-14 rounded-md border px-1.5 py-1 transition-all duration-150 ease-in-out",
        isOver
          ? "border-indigo-500 bg-indigo-50 ring-2 ring-indigo-500/30"
          : "border-dashed border-slate-300 bg-slate-50",
      ].join(" ")}
    >
      <div className="flex items-baseline justify-between">
        <span className="text-[12px] font-semibold text-slate-600">{box.label}</span>
        <span className="text-[13px] font-bold tabular-nums text-slate-800">
          {box.entries.length}
        </span>
      </div>
      <div className="mt-0.5 flex flex-wrap gap-1">
        {box.entries.map((e) => (
          <OffBoxEntry
            key={e.assignmentId}
            entry={e}
            offKind={box.offKind}
            editable={editable}
            onEditTime={onEditTime}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * 箱の中の1名。🔴 プールへ戻すと外れる（盤面の名札をプールへ戻すのと同じ手つき・11/30 柴山）。
 * 🔴 内勤は時刻を添え、押すと時刻を直せる（2026-12-11）。ドラッグは 4px 動かしてから始まるので、押すのとは混ざらない
 */
function OffBoxEntry({
  entry,
  offKind,
  editable,
  onEditTime,
}: {
  entry: OffBox["entries"][number];
  offKind: OffKind;
  editable: boolean;
  onEditTime: (entry: OffBox["entries"][number], offKind: OffKind) => void;
}) {
  const timed = TIMED_OFF_KINDS.includes(offKind);
  const optimistic = entry.assignmentId.startsWith("optimistic:");
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `offentry:${entry.assignmentId}`,
    data: { type: "offEntry", assignmentId: entry.assignmentId, offKind, view: entry.view },
    // 楽観更新の仮 id のあいだは掴ませない（サーバに無い id で外そうとしてしまう）
    disabled: !editable || entry.assignmentId.startsWith("optimistic:"),
  });
  return (
    <span
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={timed && editable && !optimistic ? () => onEditTime(entry, offKind) : undefined}
      title={
        timed && editable
          ? `${entry.view.guard.name}（押すと時刻を直せます。プールへ戻すと外れます）`
          : entry.view.guard.name
      }
      className={[
        "touch-none rounded border px-1 text-[12px] leading-5",
        timed && !optimistic && !entry.time ? DUTY_TIME_MISSING_PLATE : "border-slate-300 bg-white text-slate-700",
        "transition-all duration-150 ease-in-out",
        editable ? "cursor-grab hover:bg-slate-100" : "",
        isDragging ? "opacity-30" : "",
      ].join(" ")}
    >
      {entry.view.guard.short_name}
      {timed && !optimistic && <DutyTimeNote time={entry.time} />}
    </span>
  );
}

// ─────────────────────────────────────────────────────────
// 得意先タブ・空表示
//
// 🔴 なぜサーバから JSX ではなく**データ**を受け取るのか（2026-09-03 修正）
//   当初は「Link はサーバで描くもの」と思い込み、タブと空表示を
//   ReactNode の props として page.tsx から渡していた。**これは誤り。**
//   ・`next/link` はクライアントコンポーネントでも普通に動く
//   ・Server Component で作った JSX を Client Component の props で渡すと、
//     クライアント側で配列の子として並んだときに
//     「key が無い」と React に警告される（境界を越えた要素は未検証扱いになる）
//   → 渡すのは**プレーンなデータだけ**にし、markup は使う場所で組む。
//     RSC のペイロードに描画済み markup を積まずに済む利点もある。
// ─────────────────────────────────────────────────────────

export type CustomerTabView = {
  /** 並びの key。得意先 id、未設定は固定値 */
  id: string;
  href: string;
  label: string;
  count: number;
  /** 🔴 不足はタブに出す。開かないと分からないと、絞り込みが見落としを生む */
  shortage: number;
  active: boolean;
};

export type EmptyBoardView = {
  /** 「日勤」/「夜勤」 */
  groupLabel: string;
  dateLabel: string;
  jurisdictionName: string;
  /** 枠がある直近の日への導線。無ければ null */
  nearest: { href: string; label: string } | null;
};

/** キーの表記。文中に混ぜても「これはキー」と読めるだけの見た目にする */
function KeyCap({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded border border-slate-300 bg-slate-50 px-1 font-sans text-[11px] text-slate-700">
      {children}
    </kbd>
  );
}

/** 得意先タブ。件数と不足を持たせ、開かなくても状況が分かるようにする */
function CustomerTab({ tab }: { tab: CustomerTabView }) {
  return (
    <Link
      href={tab.href}
      className={[
        "flex items-baseline gap-1.5 rounded-md border px-2.5 py-1 text-[13px] font-semibold",
        "transition-all duration-150 ease-in-out",
        tab.active
          ? "border-indigo-600 bg-indigo-600 text-white"
          : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100",
      ].join(" ")}
    >
      <span className="max-w-[16ch] truncate">{tab.label}</span>
      <span
        className={tab.active ? "tabular-nums text-indigo-100" : "tabular-nums text-slate-500"}
      >
        {tab.count}
      </span>
      {tab.shortage > 0 && (
        <span
          className={[
            "rounded px-1 text-[11px] leading-4",
            tab.active ? "bg-white/25 text-white" : "bg-rose-100 text-rose-700",
          ].join(" ")}
          title={`${tab.shortage}名 不足`}
        >
          不足{tab.shortage}
        </span>
      )}
    </Link>
  );
}

/**
 * 🔴 空のときに何も出さない画面にしない。
 *   「壊れているのか、その日が本当に空なのか」が利用者に区別できない。
 */
function EmptyBoard({ empty }: { empty: EmptyBoardView }) {
  return (
    <div className="rounded-lg border-2 border-dashed border-slate-300 bg-white px-4 py-8 text-center">
      <p className="text-[15px] font-semibold text-slate-700">
        この日の{empty.groupLabel}の枠はありません
      </p>
      <p className="t-meta mt-1 text-slate-500">
        {empty.dateLabel} ／ {empty.jurisdictionName}
      </p>
      {empty.nearest && (
        <Link
          href={empty.nearest.href}
          className="mt-3 inline-block rounded-md bg-indigo-600 px-3 py-1.5 text-[14px] font-semibold text-white transition-all duration-150 ease-in-out hover:bg-indigo-700"
        >
          枠がある直近の日（{empty.nearest.label}）へ
        </Link>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// 本体
// ─────────────────────────────────────────────────────────

export type BoardDndProps = {
  rows: ShiftRow[];
  pool: GuardView[];
  editable: boolean;
  /** 現在の管轄。プールの「他管轄」絞り込みに使う */
  jurisdictionId: string;
  /** 得意先タブ。1つ以下なら出さない（page.tsx が空配列で渡す） */
  customerTabs: CustomerTabView[];
  /** 🔴 見出しの件数は state から数える。得意先タブで絞っていても
   *  「この日の全体」は出し続ける（絞り込みで不足を見落とさないため） */
  totalSiteCount: number;
  totalPlaced: number;
  /** 得意先タブで絞っているか */
  filtered: boolean;
  /** 枠が0件のときに出す案内 */
  empty: EmptyBoardView;
  /** 表示中の日（YYYY-MM-DD）。休みの箱に入れるときに使う */
  workDate: string;
  /** 休みの箱（有給・内勤・会欠の終日） */
  offBoxes: OffBox[];
  /** 非現場ステータス（有給・研修 …）。人数だけあればよい */
  /** 🔴 非現場（休み・内勤など）。氏名まで出す（2026-09-16） */
  offGroups: { label: string; names: string[] }[];
  /** 協力会社への貸出 */
  lentGroups: { companyName: string; siteName: string; count: number }[];
};

const POOL_FILTERS = ["自社", "協力会社", "他管轄", "資格あり"] as const;
type PoolFilter = (typeof POOL_FILTERS)[number];

export function BoardDnd({
  rows,
  pool,
  editable,
  jurisdictionId,
  customerTabs,
  totalSiteCount,
  totalPlaced,
  filtered,
  empty,
  workDate,
  offBoxes,
  offGroups,
  lentGroups,
}: BoardDndProps) {
  const [state, applyMove] = useOptimistic<BoardState, Move>({ rows, pool, offBoxes }, reduce);
  const [, startTransition] = useTransition();
  const [dragging, setDragging] = useState<
    | { kind: "plate"; plate: PlateView }
    | { kind: "pool"; view: GuardView }
    | { kind: "offEntry"; view: GuardView }
    | null
  >(null);
  const [error, setError] = useState<{ message: string; details: string[] } | null>(null);

  // プールの絞り込み（ここはサーバに聞く必要が無い＝即座に効く）
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Set<PoolFilter>>(new Set());
  const searchRef = useRef<HTMLInputElement | null>(null);
  // 🔴 「Enter で置かれる1名」を光らせるのは、検索欄に居るときだけ。
  //   常に光らせると、盤面を触っている間ずっと関係のない1枚が目立つ
  const [searchFocused, setSearchFocused] = useState(false);
  // 🔴 開いている枠の編集ダイアログ（2026-09-09）。
  //   楽観更新の state ではなく **サーバの値** を出したいので id だけ持ち、
  //   中身は state.rows から引く（保存すると refresh() で描き直される）。
  const [editingShiftId, setEditingShiftId] = useState<string | null>(null);
  // 🔴 rows は props（サーバの値）から引く。楽観 state ではないので、
  //   保存後に refresh() が走れば正しい値で開き直る。
  const editingShift = editingShiftId ? rows.find((r) => r.shift.id === editingShiftId) : null;
  // 🔴 内勤の時刻を直すダイアログ（2026-12-11）。保存すると refresh() で箱が描き直される
  const [editingTime, setEditingTime] = useState<DutyTimeDialogTarget | null>(null);
  function openTimeEditor(entry: OffBox["entries"][number], offKind: OffKind) {
    const box = state.offBoxes.find((b) => b.offKind === offKind);
    setEditingTime({
      kindLabel: box?.label ?? "",
      guardName: entry.view.guard.name,
      workDate,
      initial: entry.time,
      save: (time) => setDutyTime({ assignmentId: entry.assignmentId, time }),
    });
  }

  // 🔴 マウスを少し動かすまでドラッグを始めない。
  //   0 にすると確定バッジのクリックがドラッグとして食われる。
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor),
  );

  /** 書き込みを1か所に集める。失敗したメッセージの出し方を揃えるため */
  function run(move: Move, action: () => Promise<ActionResult>) {
    startTransition(async () => {
      applyMove(move);
      const result = await callAction(action);
      // 🔴 失敗しても画面を戻す処理は書かない。
      //   useOptimistic は transition が終わるとサーバの値に戻る＝
      //   置けなかったプレートは自動で元の場所へ帰る（§2-5「プレートが戻る」）
      // 🔴 通信断のときは callAction が details を持たない失敗を返す（`in` で見る）
      setError(
        result.ok
          ? null
          : { message: result.message, details: "details" in result ? (result.details ?? []) : [] },
      );
    });
  }

  function handleDragStart(event: DragStartEvent) {
    const data = event.active.data.current;
    if (data?.type === "plate") setDragging({ kind: "plate", plate: data.plate as PlateView });
    else if (data?.type === "pool") setDragging({ kind: "pool", view: data.view as GuardView });
    else if (data?.type === "offEntry") setDragging({ kind: "offEntry", view: data.view as GuardView });
  }

  function handleDragEnd(event: DragEndEvent) {
    setDragging(null);
    const over = event.over?.data.current;
    const active = event.active.data.current;
    if (!over || !active) return;

    // ── 休みの箱（2026-11-30） ──
    // プール → 箱
    if (active.type === "pool" && over.type === "offBox") {
      const guardId = (active.view as GuardView).guard.id;
      const offKind = over.offKind as OffKind;
      run({ type: "off", guardId, offKind }, () =>
        placeOffFromBoard({ guardId, workDate, offKind, jurisdictionId }),
      );
      return;
    }
    // 🔴 盤面の名札は直接は入れない（2手・11/30 柴山）。黙って何もしないと壊れて見えるので理由を出す
    if (active.type === "plate" && over.type === "offBox") {
      setError({
        message: "現場に置いてある人は、いったんプールに戻してから休みの箱へ入れてください。",
        details: [],
      });
      return;
    }
    if (active.type === "offEntry") {
      const assignmentId = active.assignmentId as string;
      // 箱 → 別の箱（同じ箱に戻しただけなら何もしない）
      if (over.type === "offBox") {
        const offKind = over.offKind as OffKind;
        if (offKind === active.offKind) return;
        const guardId = (active.view as GuardView).guard.id;
        run({ type: "offMove", assignmentId, offKind }, () =>
          placeOffFromBoard({ guardId, workDate, offKind, jurisdictionId }),
        );
        return;
      }
      // 箱 → プール（＝休みを外す）
      if (over.type === "pool") {
        run({ type: "unoff", assignmentId }, () => removeOffFromBoard({ assignmentId }));
        return;
      }
      if (over.type === "shift") {
        setError({
          message: "休みの人は、いったんプールに戻してから枠へ置いてください。",
          details: [],
        });
      }
      return;
    }

    // プール → 枠
    if (active.type === "pool" && over.type === "shift") {
      const guardId = (active.view as GuardView).guard.id;
      const shiftId = over.shiftId as string;
      run({ type: "place", guardId, toShiftId: shiftId }, () =>
        placeGuard({ guardId, shiftId, position: over.plateCount as number }),
      );
      return;
    }

    // 枠 → 別の枠
    if (active.type === "plate" && over.type === "shift") {
      const plate = active.plate as PlateView;
      const from = state.rows.find((r) =>
        r.plates.some((p) => p.assignmentId === plate.assignmentId),
      );
      // 同じ枠に戻しただけなら何もしない（枠の中の並べ替えは未実装）
      if (from?.shift.id === over.shiftId) return;
      run(
        { type: "move", assignmentId: plate.assignmentId, toShiftId: over.shiftId as string },
        () =>
          moveAssignment({
            assignmentId: plate.assignmentId,
            toShiftId: over.shiftId as string,
            position: over.plateCount as number,
          }),
      );
      return;
    }

    // 枠 → プール
    if (active.type === "plate" && over.type === "pool") {
      const plate = active.plate as PlateView;
      run({ type: "unplace", assignmentId: plate.assignmentId }, () =>
        unplaceAssignment({ assignmentId: plate.assignmentId }),
      );
    }
  }

  function handleToggleStatus(shiftId: string, next: "draft" | "confirmed") {
    run({ type: "status", shiftId, status: next }, () => setShiftStatus({ shiftId, status: next }));
  }

  function handleDeleteShift(shiftId: string) {
    run({ type: "deleteShift", shiftId }, () => deleteShift({ shiftId }));
  }

  function handleToggleCancel(shiftId: string, cancelled: boolean) {
    run({ type: "cancel", shiftId, cancelled }, () => setShiftCancelled({ shiftId, cancelled }));
  }

  // ── プールの絞り込み ──────────────────────────────────
  const visiblePool = state.pool.filter((v) => {
    if (query && !matchesGuardQuery(v.guard, query)) return false;
    if (filters.has("自社") && v.isPartner) return false;
    if (filters.has("協力会社") && !v.isPartner) return false;
    if (filters.has("他管轄") && v.guard.jurisdiction_id === jurisdictionId) return false;
    if (filters.has("資格あり") && v.qualLabels.length === 0) return false;
    return true;
  });

  // ── 検索に合う「盤面の」名札（2026-11-16・赤尾さんの要望） ──
  // 🔴 配置済みの人はプールに居ないので、プールの検索だけでは
  //   「どこかに置いたはずの人」が見つからなかった。同じ検索語で盤面も光らせる。
  //   絞り込みのボタン（自社 等）は盤面には効かせない ─ 探しているのは名前だけ
  const boardHits = query
    ? state.rows.flatMap((r) =>
        r.plates
          .filter((p) => matchesGuardQuery(p.guard, query))
          .map((p) => ({ plate: p, shiftId: r.shift.id, siteName: r.site.name })),
      )
    : [];
  const boardHitIds = new Set(boardHits.map((h) => h.plate.assignmentId));

  function toggleFilter(f: PoolFilter) {
    setFilters((prev) => {
      const next = new Set(prev);
      if (next.has(f)) {
        next.delete(f);
      } else {
        // 🔴 `自社` と `協力会社` は同時に押せない（押すと必ず0件になる）。
        //   0件の理由が「そういう人が居ない」のか「押し方が悪い」のかを
        //   画面から区別できない。後から押したほうを生かす。
        if (f === "自社") next.delete("協力会社");
        if (f === "協力会社") next.delete("自社");
        next.add(f);
      }
      return next;
    });
  }

  // ── キーボード操作（§2-8） ────────────────────────────
  //
  // 🔴 キーボードと D&D で**別の書き込み経路を作らない**。どちらも同じ run() を通す。
  //   2本あると、片方だけ直した／片方だけ楽観更新が効かない、が必ず起きる。
  const keys = useBoardKeys({
    rows: state.rows,
    candidates: visiblePool,
    enabled: editable,
    searchRef,
    onClearQuery: () => setQuery(""),
    onPlace: (guardId, shiftId) => {
      // position は D&D と同じ「いま何枚入っているか」＝末尾に足す
      const count = state.rows.find((r) => r.shift.id === shiftId)?.plates.length ?? 0;
      run({ type: "place", guardId, toShiftId: shiftId }, () =>
        placeGuard({ guardId, shiftId, position: count }),
      );
    },
    onUnplace: (assignmentId) =>
      run({ type: "unplace", assignmentId }, () => unplaceAssignment({ assignmentId })),
    onSetRole: (assignmentId, role) =>
      run({ type: "role", assignmentId, role }, () => setAssignmentRole({ assignmentId, role })),
    onSetJobType: handleSetJobType,
    onConfirm: (shiftId) => handleToggleStatus(shiftId, "confirmed"),
  });

  function handleSelect(shiftId: string, assignmentId: string | null) {
    if (!editable) return;
    keys.select(shiftId, assignmentId);
  }

  function handleSetRole(assignmentId: string, role: AssignmentRole) {
    run({ type: "role", assignmentId, role }, () => setAssignmentRole({ assignmentId, role }));
  }

  function handleSetOnsiteCancelled(assignmentId: string, cancelled: boolean) {
    run({ type: "onsiteCancel", assignmentId, cancelled }, () =>
      setAssignmentOnsiteCancelled({ assignmentId, cancelled }),
    );
  }

  function handleSetJobType(assignmentId: string, jobType: JobType | null) {
    run({ type: "job", assignmentId, jobType }, () =>
      setAssignmentJobType({ assignmentId, jobType }),
    );
  }

  return (
    <DndContext
      // 🔴 id を必ず渡す（2026-09-03）。渡さないと dnd-kit は
      //   モジュール内のカウンタで採番する（@dnd-kit/utilities の useUniqueId）。
      //   サーバ描画とクライアント描画で番号がずれ、読み上げ用の
      //   aria-describedby が食い違って **hydration mismatch** になる。
      //   1画面に DndContext は1つなので、固定文字列で足りる。
      id="board"
      sensors={sensors}
      // 🔴 pointerWithin にする。既定の rectIntersection は
      //   カードが密に並ぶ画面で「隣の枠が反応する」ことがある。
      //   ポインタが乗っている先＝置く先、が管制の期待に合う
      collisionDetection={boardCollision}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setDragging(null)}
    >
      <div className="flex min-h-0 flex-1">
        {/* ── 左：配置（現場 × 枠） ── */}
        <main className="thin-scroll min-w-0 flex-1 overflow-y-auto p-4">
          {/* 🔴 件数は楽観更新後の state から数える。サーバの値をそのまま出すと、
              プレートを置いた直後だけカードと件数が食い違って見える */}
          <div className="mb-2.5 flex items-baseline gap-2 px-0.5">
            <h1 className="text-[15px] font-semibold tracking-tight text-slate-700">配置</h1>
            <span className="t-meta text-slate-500">
              現場 {state.rows.length} 件 ／ 配置{" "}
              {state.rows.reduce((n, r) => n + r.plates.length, 0)} 名
              {filtered && (
                <span className="ml-1 text-slate-400">
                  （この日の全体は {totalSiteCount} 件 / {totalPlaced} 名）
                </span>
              )}
            </span>
          </div>

          {/* 🔴 絞り込むのは**カードだけ**。ヘッダの件数と下の「要確認」は
              その日の全体を出し続ける。絞り込みで警告が隠れると、
              見えていない現場の不足に気づけないまま当日を迎える */}
          {customerTabs.length > 0 && (
            <div className="mb-3.5 flex flex-wrap items-center gap-2">
              {customerTabs.map((tab) => (
                <CustomerTab key={tab.id} tab={tab} />
              ))}
            </div>
          )}

          {state.rows.length === 0 ? (
            <EmptyBoard empty={empty} />
          ) : (
            // 🔴 得意先の見出しで区切る（2026-11-17・赤尾さんの要望）。
            //   9/2 は「1件しか無い会社でも1行を占有し右が空く」ため見出しを置かず、カードに得意先名を出していた。
            //   管制は会社のまとまりで探しているので、右が空くことより見出しで探せることを取る。
            //   見出しは同じグリッドの中に全幅で挟む（グリッドを会社ごとに分けない＝列の幅は揃ったまま）。
            //   カードの得意先名は外した（同じ名前が2回並ぶ）。マスタへのリンクは見出しへ移した。
            //   🔴 1社に絞ったタブでも出す ── 並べ替え（要望②）の入口がここにあり、
            //   並べ替えたいのは件数の多い会社＝絞って見ている会社だから
            <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] items-stretch gap-3">
              {groupConsecutive(state.rows, (r) => r.customer?.id ?? "__none__").map((g) => {
                const customer = g.items[0].customer;
                // 同じ現場の2枠（日勤と早出など）は1件にまとめて並べ替える ── 順は現場に持たせている
                const sites = [
                  ...new Map(
                    g.items.map((r) => [r.site.id, { id: r.site.id, name: r.site.name }]),
                  ).values(),
                ];
                return (
                  <Fragment key={g.key}>
                    <div className="col-span-full -mb-1 flex items-center gap-2 border-b border-slate-300 px-0.5 pt-1 pb-1 first:pt-0">
                      {customer ? (
                        <Link
                          href={`/masters/customers/${customer.id}`}
                          className="text-[14px] font-semibold tracking-tight text-slate-800 transition-all duration-150 ease-in-out hover:text-indigo-700 hover:underline"
                        >
                          {customer.name}
                        </Link>
                      ) : (
                        <span className="text-[14px] font-semibold text-slate-500">（得意先が未設定）</span>
                      )}
                      <span className="t-meta text-slate-500">{g.items.length} 件</span>
                      {editable && customer && sites.length > 1 && (
                        // 🔴 key に並びを含める：保存して盤面が読み直されたら、小窓の初期値も新しい順にする
                        <ReorderSitesDialog
                          key={sites.map((x) => x.id).join(",")}
                          customerId={customer.id}
                          customerName={customer.name}
                          sites={sites}
                        />
                      )}
                    </div>
                    {g.items.map((row) => (
                      <ShiftRowCard
                        key={row.shift.id}
                        row={row}
                        editable={editable}
                        selected={keys.selection.shiftId === row.shift.id}
                        selectedPlateId={
                          keys.selection.shiftId === row.shift.id ? keys.selection.assignmentId : null
                        }
                        searchHitIds={boardHitIds}
                        onToggleStatus={handleToggleStatus}
                        onToggleCancel={handleToggleCancel}
                        onDelete={handleDeleteShift}
                        onEdit={setEditingShiftId}
                        onSelect={handleSelect}
                        onSetRole={handleSetRole}
                        onSetJobType={handleSetJobType}
                        onSetOnsiteCancelled={handleSetOnsiteCancelled}
                      />
                    ))}
                  </Fragment>
                );
              })}
            </div>
          )}
        </main>

        {/* ── 右：隊員プール ── */}
        <PoolPane poolCount={state.pool.length}>
          <PoolDropArea>
            <div className="px-3 py-2">
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={keys.onSearchKeyDown}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setSearchFocused(false)}
                placeholder="氏名で検索（/ でここへ）"
                className="h-10 w-full rounded-md border-2 border-slate-300 px-2.5 text-[14px] transition-all duration-150 ease-in-out outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {POOL_FILTERS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => toggleFilter(f)}
                    aria-pressed={filters.has(f)}
                    className={[
                      "t-meta cursor-pointer rounded-md border-2 px-2 py-1",
                      "transition-all duration-150 ease-in-out",
                      filters.has(f)
                        ? "border-indigo-600 bg-indigo-600 text-white"
                        : "border-slate-300 bg-white text-slate-600 hover:bg-slate-100",
                    ].join(" ")}
                  >
                    {f}
                  </button>
                ))}
              </div>
              {/* 🔴 絞り込んだ結果が0件なら、そう言う。
                  空欄のままだと「全員配置済み」と読み違える */}
              {visiblePool.length !== state.pool.length && (
                <div className="t-meta mt-1.5 text-slate-500">
                  {visiblePool.length} 名を表示（未配置 {state.pool.length} 名中）
                </div>
              )}
              {/* 盤面で見つかった人。押すとその現場のカードまで動く
                  🔴 0件でも出す。「盤面に居ない」と「探していない」を区別するため */}
              {query && (
                <div className="t-meta mt-1.5 rounded border border-indigo-200 bg-indigo-50 px-2 py-1 text-slate-700">
                  <span className="font-semibold">盤面に {boardHits.length} 名</span>
                  {filtered && <span className="text-slate-500">（表示中の得意先の中だけ）</span>}
                  {boardHits.length > 0 && (
                    <ul className="mt-0.5 space-y-0.5">
                      {boardHits.slice(0, 8).map((h) => (
                        <li key={h.plate.assignmentId}>
                          <button
                            type="button"
                            onClick={() => scrollToShift(h.shiftId)}
                            className="cursor-pointer text-left text-indigo-700 underline-offset-2 transition-all duration-150 ease-in-out hover:underline"
                          >
                            {h.plate.guard.name}
                            <span className="ml-1 text-slate-500">→ {h.siteName}</span>
                          </button>
                        </li>
                      ))}
                      {boardHits.length > 8 && (
                        <li className="text-slate-500">ほか {boardHits.length - 8} 名</li>
                      )}
                    </ul>
                  )}
                </div>
              )}

              {/* ── キーの案内 ──
                  🔴 ショートカットは**見えていないと使われない**。
                    「知っている人だけ速い」は、覚える気のない人の速度が
                    現行（べんり君）より落ちるということ。常時1行だけ出す。
                  🔴 押したのに何も起きなかったときは、同じ場所で理由を出す。
                    無反応だと「壊れている」と読まれる。 */}
              {editable &&
                (keys.notice ? (
                  <div
                    role="status"
                    className="t-meta mt-2 rounded border border-amber-400 bg-amber-50 px-2 py-1 text-amber-800"
                  >
                    {keys.notice}
                  </div>
                ) : (
                  <div className="t-meta mt-2 leading-snug text-slate-500">
                    <KeyCap>↑↓</KeyCap> 枠 <KeyCap>←→</KeyCap> プレート <KeyCap>Enter</KeyCap>{" "}
                    枠→検索→配置 <KeyCap>Esc</KeyCap> 盤面へ戻る
                    <br />
                    <KeyCap>/</KeyCap> 検索 <KeyCap>Del</KeyCap> 外す <KeyCap>L</KeyCap> 隊長{" "}
                    <KeyCap>Ctrl+S</KeyCap> この枠を確定
                  </div>
                ))}
            </div>

            {/* ── 休みの箱（2026-11-30）。プールから引っぱって入れる＝終日。プールへ戻すと外れる ── */}
            <div className="grid grid-cols-3 gap-2 px-3 pb-2">
              {state.offBoxes.map((b) => (
                <OffBoxDropArea key={b.offKind} box={b} editable={editable} onEditTime={openTimeEditor} />
              ))}
            </div>

            {/* 🔴 3列（2026-10-05）。4列だと名札が狭く、名前やバッジが入りきらなかった */}
            {/* 🔴 あかさたなの見出しを挟む（2026-11-17・赤尾さんの要望）。並びはフリガナ順のまま。
                見出しは同じグリッドに全幅で挟む。光らせる位置（keys.cursor）は visiblePool の通し番号で数える */}
            <div className="grid grid-cols-3 gap-2 px-3 pb-3">
              {groupConsecutive(
                visiblePool.map((view, i) => ({ view, i })),
                (x) => kanaRow(x.view.guard.name_kana),
              ).map((g) => (
                <Fragment key={g.key}>
                  <div className="col-span-full -mb-1 border-b border-slate-200 px-0.5 text-[12px] font-semibold text-slate-500">
                    {g.key}
                  </div>
                  {g.items.map(({ view, i }) => (
                    // 🔴 Enter で置かれる1名を光らせる。「どれが置かれるのか」が
                    //   見えないまま Enter を押させると、外れたときに原因が分からない
                    <div
                      key={view.guard.id}
                      className={
                        searchFocused && i === keys.cursor
                          ? "rounded-lg outline-2 outline-offset-1 outline-indigo-600"
                          : ""
                      }
                    >
                      <DraggablePoolPlate view={view} disabled={!editable} />
                    </div>
                  ))}
                </Fragment>
              ))}
            </div>

            {/* 非現場ステータス */}
            {/* 🔴 氏名まで出す（2026-09-16・管制の要望）。
                休みの隊員はプールから消えるので、**消えた人を確かめる場所**がここになる。
                件数だけだと「誰が休みか」を別の画面へ探しに行くことになっていた。
                区分を指定した休み（一部勤務可）は見出しに「有給（夜A）」のように出る。 */}
            <PaneHeading
              title="非現場"
              sub={`${offGroups.reduce((n, g) => n + g.names.length, 0)} 名`}
            />
            <div className="px-3 py-2">
              {offGroups.length === 0 && (
                <p className="t-meta text-slate-400">この日は居ません</p>
              )}
              {offGroups.map((g) => (
                <div key={g.label} className="border-b border-slate-200 py-1.5 last:border-b-0">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[13px] font-semibold text-slate-700">{g.label}</span>
                    <span className="text-[14px] font-bold tabular-nums text-slate-800">
                      {g.names.length}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5">
                    {g.names.map((n, i) => (
                      <span key={`${n}-${i}`} className="t-meta text-slate-500">
                        {n}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* 協力会社への貸出。🔴 請求に効くため第1弾から持つ（data-model.md §4-2） */}
            <PaneHeading
              title="貸出中（協力会社へ）"
              sub={`${lentGroups.reduce((n, g) => n + g.count, 0)} 名`}
            />
            <div className="px-3 py-2">
              {lentGroups.map((g) => (
                <div
                  key={`${g.companyName}:${g.siteName}`}
                  className="flex items-baseline gap-2 border-b border-slate-200 py-1"
                >
                  <span className="text-[14px] font-semibold text-slate-800">{g.companyName}</span>
                  <span className="t-meta truncate text-slate-500">{g.siteName}</span>
                  <span className="ml-auto text-[15px] font-bold tabular-nums text-slate-800">
                    {g.count}
                  </span>
                </div>
              ))}
            </div>
          </PoolDropArea>
        </PoolPane>
      </div>

      {/* ── ドラッグ中に指の下へ付いてくる1枚 ──
          🔴 元の場所に薄く残したまま、掴んだものを別に描く。
             どこから来て今どこにいるかが同時に見える */}
      <DragOverlay dropAnimation={null}>
        {dragging?.kind === "plate" && (
          <div className="rotate-2 opacity-95 shadow-lg">
            <Plate plate={dragging.plate} />
          </div>
        )}
        {(dragging?.kind === "pool" || dragging?.kind === "offEntry") && (
          <div className="rotate-2 opacity-95 shadow-lg">
            <PoolPlate view={dragging.view} />
          </div>
        )}
      </DragOverlay>

      {/* ── 失敗の通知 ──
          🔴 レイアウトを押し広げない位置に出す。カードが動くと
             「何が起きたか」より「表示が崩れた」に見える */}
      {error && (
        <div
          role="alert"
          className="fixed top-16 left-1/2 z-50 flex max-w-[720px] -translate-x-1/2 items-start gap-3 rounded-lg border-2 border-rose-400 bg-white px-4 py-2.5 text-left shadow-lg"
        >
          <span className="t-badge mt-0.5 shrink-0 rounded bg-rose-100 px-1.5 py-0.5 leading-5 text-rose-700">
            置けません
          </span>
          <div className="min-w-0 text-[14px] leading-snug text-slate-800">
            {error.message}
            {/* 🔴 誰が・どことどこで重なっているかを名前で出す（2026-09-04） */}
            {error.details.length > 0 && (
              <ul className="mt-1.5 space-y-0.5 border-t border-slate-200 pt-1.5">
                {error.details.slice(0, 8).map((d) => (
                  <li key={d} className="text-[13px] text-slate-700">
                    ・{d}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="ml-1 shrink-0 cursor-pointer rounded px-1.5 text-[13px] text-slate-500 transition-all duration-150 ease-in-out hover:bg-slate-100 hover:text-slate-800"
          >
            閉じる
          </button>
        </div>
      )}

      {/* ── 枠の編集（2026-09-09） ─────────────────────────
          🔴 「それぞれの枠から確認・編集」（柴山）への対応。
             カードの「編集」から開く。現場そのものは差し替えない。 */}
      {editingShift && (
        <ShiftEditDialog
          shift={editingShift.shift}
          siteName={editingShift.site.name}
          onClose={() => setEditingShiftId(null)}
        />
      )}
      {editingTime && <DutyTimeDialog target={editingTime} onClose={() => setEditingTime(null)} />}
    </DndContext>
  );
}
