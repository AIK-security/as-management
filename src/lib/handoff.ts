// S-02 べんり君への引き渡し ─ 18列CSV の組み立て（2026-10-06）。
//
// 設計：docs/screen-design.md §3／仕様：docs/shiftmax-api-analysis.md §3（18列）・§7-6-2（日付）
//
// 🔴 この工程は**要る**（2026-10-09 決着・requirements.md §8-1）。ShiftMax が勤怠・給与を計算し、
//   給与明細を出している（確認担当の回答）。配置が渡らないと給与が止まる。
//   第2弾以降で給与を置き換えたら、**このファイルと /handoff を消すだけ**で捨てられる（設計原則5）。
//
// 🔴 新システムは ShiftMax と通信しない。ここは CSV を作るだけで、送るのはべんり君のコピー
//   （追加する fncImportAndSend）。認証情報もここには来ない（2026-08-31 決定）。
//
// 2026-10-06 に決めたこと（柴山）：
//   1. 協力会社の隊員は個人で出さず「応援」の行として出す。会社名は予定コメントに足す
//   2. ~~中止にした枠は区分を「日勤現中／夜勤現中」に読み替える~~
//      → 🔴 2026-10-08 訂正：**中止にした枠は出さない**。管制の答え（美土路さん経由）で、
//        前日・当日朝の中止は A表で ×、**べんり君からは消している**と分かった。
//        現着中止は区分「日勤現中／夜勤現中」の枠として別に持つ（その枠はそのまま出る）
//   3. 警備先番号が引けない枠が1つでもあれば、ダウンロードさせない（べんり君は送信ごと止まるため）
//   4. 休み・内勤・教育は出さない（事務が ShiftMax で使っているかを先に聞く）
//      → 🔴 2026-10-09：**研修・会社都合欠勤は給与計算で見ている**と分かった。足す。
//      → 2026-10-13：べんり君での入れ方が分かった（hearing-jimu.md 確認・Slack 版の末尾）。
//        どちらも「得意先 And Security × 勤務（教育／会社欠）」の行を隊員1人1行で作り、備考に「研修」等。
//        **会社都合欠勤は出す**（下の ABSENT_COMPANY）。確定の概念が無いので、入っていれば出す（柴山）。
//        ~~研修は、勤務名＝研修をした現場名・時刻を新システムが持っていないため**まだ出さない**~~
//      → 2026-11-10：**研修も出す**（下の TRAINING）。週表で研修に現場と時刻を入れるようにした。
//        時刻は研修をした現場の上下番時刻（確認担当）。勤務名＝現場名・備考＝「研修」（べんり君の今の形のまま）。
//        🔴 現場が未入力の研修が1件でもあればダウンロードさせない（時刻の無い行を給与側へ渡さない・柴山）
//      → 2026-12-10：**有休・振休も出す**（下の NO_TIME_OFFS）。確認担当の回答で、有休・内勤も給与計算で使っていると分かった。
//        ~~内勤と新任教育はまだ出していない~~
//      → 2026-12-11：**内勤・管制（102 内勤）と新任教育（104 新任）も出す**（下の OFFICE・NEW_HIRE）。
//        内勤・管制に時刻を持たせ、研修に新任の印を足した。時刻の無い内勤があればダウンロードさせない（研修と同じ）
//   5. 貸出（AS の隊員を協力会社へ出す）は出さない（べんり君での扱いが未確認）
//   6. 班名は空、サブは role='sub' のときだけ 1
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/fetch-all";
import { WORK_KIND_LABEL, compareByKana, toShiftMaxDate } from "@/lib/board-format";
import { TIMED_OFF_KINDS } from "@/lib/duty-time";
import type { OffKind, WorkKind } from "@/lib/types";

/**
 * 18列の見出し。
 * 🟠 15〜17列目は、べんり君が「設定」シートの値で書き換えてから送っている（shiftmax-api-analysis.md §3）。
 *   2026-10-07 確認：設定シート（9月のべんり君）の値は3つとも空＝**見出しは空で送られている**。
 *   CSV は人が読めるよう既定の名前で出し、書き換えはべんり君側の読み込みマクロで今と同じに行う。
 */
export const HANDOFF_HEADER = [
  "日付",
  "現場コード",
  "警備先番号",
  "現場名",
  "班名",
  "開始時間",
  "開始分",
  "終了時間",
  "終了分",
  "昼休憩",
  "個人コード",
  "隊員ナンバー",
  "社員名",
  "予定コメント",
  "リーダー",
  "サブ",
  "遠距離",
  "請求備考",
] as const;

/** 画面で並べる1行（CSV の1行と一対一）。cells が CSV にそのまま出る */
export type HandoffRow = {
  /** 休みの行（会社都合欠勤・有休・振休・研修・新任・内勤）は枠が無いので null */
  shiftId: string | null;
  /** 画面で「応援に寄せた」「空き」「会社都合欠勤」「有休」「振休」「研修」「新任」「内勤」を見分けるための印。CSV には出ない */
  note:
    | "partner"
    | "vacant"
    | "absentCompany"
    | "paidLeave"
    | "substituteHoliday"
    | "training"
    | "newHire"
    | "office"
    | null;
  /** 🔴 この人だけ現着中止（2026-10-08）。画面で「現中」と見せるための印。CSV には出ない */
  onsiteCancelled: boolean;
  cells: string[];
};

/** 警備先番号が引けなかった枠 */
export type HandoffMissing = {
  siteName: string;
  customerName: string | null;
  kindLabel: string;
  /** 🔴 得意先に担当コードがまだ無い（べんり君で未登録・2026-11-16）。原因が違うので言い分ける */
  noCustomerCode?: boolean;
};

export type HandoffData = {
  date: string;
  rows: HandoffRow[];
  /** 確定した枠の数（＝出力の対象） */
  confirmedShifts: number;
  /** 仮組みの枠の数（出力しない。画面で知らせるだけ） */
  draftShifts: number;
  missing: HandoffMissing[];
  /** 協力会社の隊員がいたのに「応援」の隊員が見つからない（出力を止める） */
  partnerGuardMissing: boolean;
  /** 🔴 現場・時刻が未入力の研修（隊員名）。1件でもあれば出力を止める（2026-11-10） */
  trainingMissing: string[];
  /** 🔴 時刻が未入力の内勤・管制（隊員名）。1件でもあれば出力を止める（2026-12-11） */
  officeTimeMissing: string[];
};

type ShiftRaw = {
  id: string;
  work_kind: WorkKind;
  status: "draft" | "confirmed";
  cancelled_at: string | null;
  headcount: number;
  start_h: number;
  start_m: number;
  end_h: number;
  end_m: number;
  break_min: number | null;
  plan_comment: string | null;
  billing_note: string | null;
  site: {
    name: string;
    customer: { staff_code: string | null; name: string } | null;
  } | null;
  assignments: {
    kind: string;
    status: string;
    role: string;
    is_long_distance: boolean;
    position: number;
    /** 🔴 この人だけ現着中止（2026-10-08）。行の区分を「現中」にして出す */
    onsite_cancelled: boolean;
    guard: {
      staff_code: string | null;
      guard_no: string | null;
      name: string;
      company: { kind: string; name: string } | null;
    } | null;
  }[];
};

/** 夜勤を後ろに置く並び（べんり君は日勤→夜勤の順で1日を作っている） */
const KIND_ORDER: Record<WorkKind, number> = {
  day: 0,
  dayCancel: 1,
  nightA: 2,
  nightB: 3,
  nightCancel: 4,
};

/**
 * 勤務マスタ（duty_codes）を引くときの区分の名前。
 * 現着中止は区分「日勤現中／夜勤現中」の枠なので、そのまま引ける
 *   （日勤現中 217件・夜勤現中 211件が得意先ごとに揃っている・data-gap-20260917.md §2-1）。
 */
/** ShiftMax の区分「夜勤」（A／B の無い夜勤）。新システムでは夜A として持っている（dutyFor 参照） */
const NIGHT_UNSPLIT_LABEL = "夜勤";

function kindLabelOf(shift: Pick<ShiftRaw, "work_kind">): string {
  return WORK_KIND_LABEL[shift.work_kind];
}

/**
 * 🔴 人ごとの現着中止（2026-10-08）。その人の行だけ「現中」の区分で引く。
 *   べんり君では、現着中止の人は現中の区分の行として送っている。
 */
const ONSITE_CANCEL_KIND: Record<WorkKind, WorkKind> = {
  day: "dayCancel",
  dayCancel: "dayCancel",
  nightA: "nightCancel",
  nightB: "nightCancel",
  nightCancel: "nightCancel",
};

/**
 * 🔴 会社都合欠勤の行（2026-10-13・確認担当がべんり君で作っている形）。
 *   得意先は ㈱And Security（担当コード 107）、勤務は区分「会社欠」（警備先番号 107）。
 *   本番の customers・duty_codes にあることを 10/13 に確かめた。
 *   番号はコードに書かず、〈担当コード × 区分〉で duty_codes から引く（現場の行と同じ引き方）。
 *   時刻・休憩は空（べんり君でも空）。勤務名と備考（＝予定コメント）は「会社都合欠勤」。
 */
const ABSENT_COMPANY = {
  customerStaffCode: "107",
  customerName: "㈱And Security",
  kindLabel: "会社欠",
  label: "会社都合欠勤",
} as const;

/**
 * 🔴 時刻の無い休みの行（2026-12-10 に会社都合欠勤の作りを広げた）。どれも得意先 ㈱And Security（107）。
 *   確認担当の回答（12/10）：有休・内勤は管制が入れ、確認担当が直し、**給与計算で使っている** → 出す。
 *   区分（kindLabel）は ShiftMax 勤務マスターの「略称」そのまま。🔴 有休は末尾に「.」が付く（9月のべんり君で確認）。
 *   予定コメント：会社都合欠勤は「会社都合欠勤」（10/13）／有休は空（9/28 のべんり君で空）／振休は9月に1件だけで空とした。
 *   内勤（102・時刻あり）と新任教育（104）はまだ出さない ── 新システムが時刻を持っていない（次の段）。
 */
type NoTimeOffNote = "absentCompany" | "paidLeave" | "substituteHoliday";
const NO_TIME_OFFS: readonly {
  offKind: OffKind;
  note: NoTimeOffNote;
  kindLabel: string;
  label: string;
  comment: string;
}[] = [
  { offKind: "absent_company", note: "absentCompany", kindLabel: ABSENT_COMPANY.kindLabel, label: ABSENT_COMPANY.label, comment: ABSENT_COMPANY.label },
  { offKind: "paid_leave", note: "paidLeave", kindLabel: "有休.", label: "有給休暇", comment: "" },
  { offKind: "substitute_holiday", note: "substituteHoliday", kindLabel: "振休", label: "振替休日", comment: "" },
];

/**
 * 🔴 新任教育の行（2026-12-11・9/1 のべんり君で確認）。研修の行に is_new_hire の印があるもの。
 *   得意先 ㈱And Security（107）× 区分「新任」→ 104。勤務名「新任教育」・時刻あり。
 *   備考は「8h」の1例しか見ていないので空で出す（時刻から計算できる値でもある）。
 */
const NEW_HIRE = {
  customerStaffCode: "107",
  customerName: "㈱And Security",
  kindLabel: "新任",
  label: "新任教育",
} as const;

/**
 * 🔴 内勤の行（2026-12-11・9/1 のべんり君で確認）。
 *   得意先 ㈱And Security（107）× 区分「内勤」→ 102。勤務名「内勤」・時刻は人ごと・備考は空。
 *   新システムの「管制」（昼の管制）も 102 内勤で出す ── べんり君に昼の管制を入れる番号は 102 しか無い（12/10 決定5）。
 *   夜勤管制（106）は AS の現場の枠なので、ここではなく枠の行で出る。
 */
const OFFICE = {
  customerStaffCode: "107",
  customerName: "㈱And Security",
  kindLabel: "内勤",
  label: "内勤",
} as const;

/**
 * 🔴 研修の行（2026-11-10・確認担当がべんり君で作っている形）。
 *   得意先は ㈱And Security（担当コード 107）、勤務は区分「教育」。
 *   勤務名（4列目）＝研修をした現場名、時刻＝その現場の上下番時刻、備考（予定コメント）＝「研修」。
 *   番号は会社都合欠勤と同じく〈担当コード × 区分〉で duty_codes から引く。
 */
const TRAINING = {
  customerStaffCode: "107",
  customerName: "㈱And Security",
  kindLabel: "教育",
  label: "研修",
} as const;

const flag = (b: boolean) => (b ? "1" : "0");

/**
 * 全項目を `"` で囲む。値の中の `"` は `""` にする（べんり君の fncCreateCsv_Kansei と同じ）。
 * 🔴 csv.ts の toCsv は「必要なときだけ囲む」なので使わない。形をべんり君に揃える。
 * 末尾にも CRLF を付ける（同上）。
 */
export function toHandoffCsv(rows: readonly HandoffRow[]): string {
  const lines = [HANDOFF_HEADER as readonly string[], ...rows.map((r) => r.cells)];
  return lines.map((l) => l.map((v) => `"${v.replaceAll('"', '""')}"`).join(",")).join("\r\n") + "\r\n";
}

export async function getHandoffData(workDate: string, jurisdictionId: string): Promise<HandoffData> {
  const supabase = await createClient();

  const [shiftRes, supportRes, absentRes, trainingRes, officeRes] = await Promise.all([
    supabase
      .from("shifts")
      .select(
        `id, work_kind, status, cancelled_at, headcount,
         start_h, start_m, end_h, end_m, break_min, plan_comment, billing_note,
         site:sites ( name, customer:customers ( staff_code, name ) ),
         assignments (
           kind, status, role, is_long_distance, position, onsite_cancelled,
           guard:guards ( staff_code, guard_no, name, company:companies ( kind, name ) )
         )`,
      )
      .eq("work_date", workDate)
      .eq("jurisdiction_id", jurisdictionId)
      .order("start_h")
      .order("start_m")
      .order("id"),
    // 🔴 協力会社の隊員は ShiftMax に個人で存在しない。「応援」1枠に寄せる（決定1・2026-08-31）。
    //   社員マスターの「応援　東京」（個人コード 524）。名前で引くのは、コードを画面のどこにも
    //   書き込まないため（コードが変わってもマスタを直せば追随する）
    supabase
      .from("guards")
      .select("staff_code, guard_no, name, jurisdiction_id")
      .like("name", "応援%")
      .eq("status", "active"),
    // 時刻の無い休み（会社都合欠勤・有休・振休）。休みは枠に属さないので、入れた画面の管轄で絞る。
    // 🔴 2026-12-11 まで隊員の管轄で絞っていた。9/1 のべんり君で神奈川の隊員の内勤が東京で送られていたため、
    //   「どの管轄の画面で入れたか」（off_jurisdiction_id）に改めた。休みの画面から入れたものは DB が隊員の管轄で埋める
    supabase
      .from("assignments")
      .select("off_kind, guard:guards!inner ( staff_code, guard_no, name, name_kana, jurisdiction_id )")
      .eq("work_date", workDate)
      .eq("kind", "off")
      .in(
        "off_kind",
        NO_TIME_OFFS.map((o) => o.offKind),
      )
      .eq("status", "planned")
      .eq("off_jurisdiction_id", jurisdictionId),
    // 研修（週表の業務外）。会社都合欠勤と同じく入れた画面の管轄で絞る（2026-11-10・12-11）
    supabase
      .from("assignments")
      .select(
        `duty_start_h, duty_start_m, duty_end_h, duty_end_m, duty_break_min, is_new_hire,
         duty_site:sites ( name ),
         guard:guards!inner ( staff_code, guard_no, name, name_kana, jurisdiction_id )`,
      )
      .eq("work_date", workDate)
      .eq("kind", "off")
      .eq("off_kind", "training")
      .eq("status", "planned")
      .eq("off_jurisdiction_id", jurisdictionId),
    // 内勤・管制（2026-12-11）。休みと同じく入れた画面の管轄で絞る。
    // 🔴 一部勤務可（off_work_kind あり）も出す ── 内勤をした事実は変わらない
    supabase
      .from("assignments")
      .select(
        `duty_start_h, duty_start_m, duty_end_h, duty_end_m, duty_break_min,
         guard:guards!inner ( staff_code, guard_no, name, name_kana, jurisdiction_id )`,
      )
      .eq("work_date", workDate)
      .eq("kind", "off")
      .in("off_kind", TIMED_OFF_KINDS)
      .eq("status", "planned")
      .eq("off_jurisdiction_id", jurisdictionId),
  ]);
  if (shiftRes.error) throw new Error(`枠の取得に失敗しました: ${shiftRes.error.message}`);
  if (supportRes.error) throw new Error(`応援の隊員の取得に失敗しました: ${supportRes.error.message}`);
  if (absentRes.error) throw new Error(`休み（会社都合欠勤・有休・振休）の取得に失敗しました: ${absentRes.error.message}`);
  if (trainingRes.error) throw new Error(`研修の取得に失敗しました: ${trainingRes.error.message}`);
  if (officeRes.error) throw new Error(`内勤・管制の取得に失敗しました: ${officeRes.error.message}`);

  const allShifts = (shiftRes.data ?? []) as unknown as ShiftRaw[];
  // 🔴 中止（前日・当日朝）は出さない。べんり君では消している（決定2・2026-10-08 訂正）。
  //   仮組みの件数にも数えない（確定しても出ないものを「確定してください」と言わない）
  const liveShifts = allShifts.filter((s) => s.cancelled_at === null);
  const shifts = liveShifts
    .filter((s) => s.status === "confirmed")
    // 日勤→夜勤の順。同じ区分の中は取得時の順（開始時刻順）のまま（sort は安定）
    .sort((a, b) => KIND_ORDER[a.work_kind] - KIND_ORDER[b.work_kind]);

  const supports = (supportRes.data ?? []) as {
    staff_code: string | null;
    guard_no: string | null;
    name: string;
    jurisdiction_id: string;
  }[];
  // 管轄が同じものを優先する（今は「応援　東京」1件だけ）
  const support = supports.find((g) => g.jurisdiction_id === jurisdictionId) ?? supports[0] ?? null;

  // ── 警備先番号（〈得意先の担当コード × 区分〉→ 番号）──────────────
  // 🔴 duty_codes は 1,593行あり、1,000行で切れる。必要な得意先だけに絞ったうえで最後まで読む
  type OffGuard = { staff_code: string | null; guard_no: string | null; name: string; name_kana: string | null };
  const absents = (
    (absentRes.data ?? []) as unknown as {
      off_kind: OffKind;
      guard: OffGuard;
    }[]
  )
    // フリガナ順（プールと同じ並び）。同じ人が区分違いで2行あっても、べんり君と同じく行のまま出す
    .sort((a, b) => compareByKana(a.guard, b.guard));

  type TrainingRaw = {
    duty_start_h: number | null;
    duty_start_m: number | null;
    duty_end_h: number | null;
    duty_end_m: number | null;
    duty_break_min: number | null;
    is_new_hire: boolean;
    duty_site: { name: string } | null;
    guard: { staff_code: string | null; guard_no: string | null; name: string; name_kana: string | null };
  };
  // フリガナ順（会社都合欠勤と同じ並び）
  const trainings = ((trainingRes.data ?? []) as unknown as TrainingRaw[]).sort((a, b) =>
    compareByKana(a.guard, b.guard),
  );

  type OfficeRaw = {
    duty_start_h: number | null;
    duty_start_m: number | null;
    duty_end_h: number | null;
    duty_end_m: number | null;
    duty_break_min: number | null;
    guard: { staff_code: string | null; guard_no: string | null; name: string; name_kana: string | null };
  };
  // フリガナ順（ほかの休みと同じ並び）
  const offices = ((officeRes.data ?? []) as unknown as OfficeRaw[]).sort((a, b) =>
    compareByKana(a.guard, b.guard),
  );

  const customerCodes = [
    ...new Set([
      ...shifts.map((s) => s.site?.customer?.staff_code).filter((c): c is string => !!c),
      ...(absents.length > 0 ? [ABSENT_COMPANY.customerStaffCode] : []),
      ...(trainings.length > 0 ? [TRAINING.customerStaffCode] : []),
      ...(offices.length > 0 ? [OFFICE.customerStaffCode] : []),
    ]),
  ];
  const dutyRes =
    customerCodes.length === 0
      ? { data: [] as { guard_target_no: string; sm_site_code: string; kind_label: string; customer_staff_code: string }[], error: null }
      : await fetchAll<{
          guard_target_no: string;
          sm_site_code: string;
          kind_label: string;
          customer_staff_code: string;
        }>((from, to) =>
          supabase
            .from("duty_codes")
            .select("guard_target_no, sm_site_code, kind_label, customer_staff_code")
            .in("customer_staff_code", customerCodes)
            .order("guard_target_no")
            .range(from, to),
        );
  if (dutyRes.error) throw new Error(`勤務マスタの取得に失敗しました: ${dutyRes.error.message}`);
  const dutyByKey = new Map(
    dutyRes.data.map((d) => [`${d.customer_staff_code}:${d.kind_label}`, d]),
  );

  // ── 行を組み立てる ─────────────────────────────────────
  const date = toShiftMaxDate(workDate);
  const rows: HandoffRow[] = [];
  const missing: HandoffMissing[] = [];
  let partnerGuardMissing = false;

  const missingKeys = new Set<string>();

  for (const s of shifts) {
    const customer = s.site?.customer ?? null;
    // 🔴 警備先番号は〈得意先 × 区分〉で引く。人ごとの現着中止があると、同じ枠の中で区分が変わる
    // 🔴 2026-12-10：夜A の枠は、その得意先に区分「夜勤」（A／B の無い夜勤）があれば「夜勤」で引く。
    //   取込では「夜勤 → 夜A」にまとめた（管制の答え 10/8：夜勤は A夜勤と同じ ─ extract-assignments.py）。
    //   ただし ShiftMax の勤務マスターでは番号が別。べんり君9月分との突き合わせで判明：
    //     ・AS（担当コード 107）は 夜勤＝106「夜勤管制」・夜A＝1100931「各所」。9月は 106 が延べ22人・1100931 は0人
    //       → 夜A で引くと、夜勤管制が別の勤務として給与側へ渡っていた
    //     ・ほかに「夜勤」しか持たない得意先が5件ある（夜A が無い）→ 夜A で引くと赤枠で止まっていた
    //   「夜勤」と「夜A」の両方を持つのは 107 だけ（2026-12-10・9月のべんり君の勤務マスター）。
    const dutyFor = (kind: WorkKind) => {
      const kindLabel = kindLabelOf({ work_kind: kind });
      const code = customer?.staff_code;
      const duty = !code
        ? undefined
        : (kind === "nightA" ? dutyByKey.get(`${code}:${NIGHT_UNSPLIT_LABEL}`) : undefined) ??
          dutyByKey.get(`${code}:${kindLabel}`);
      const key = `${s.id}:${kindLabel}`;
      if (!duty && !missingKeys.has(key)) {
        missingKeys.add(key);
        missing.push({
          siteName: s.site?.name ?? "（現場不明）",
          customerName: customer?.name ?? null,
          kindLabel,
          noCustomerCode: !!customer && !customer.staff_code,
        });
      }
      return duty;
    };

    const common = (
      duty: ReturnType<typeof dutyFor>,
      personal: [string, string, string],
      comment: string,
      leader: boolean,
      sub: boolean,
      far: boolean,
    ) => [
      date,
      duty?.sm_site_code ?? "",
      duty?.guard_target_no ?? "",
      s.site?.name ?? "",
      "", // 班名：実データで全件空（決定6）
      String(s.start_h),
      String(s.start_m),
      String(s.end_h),
      String(s.end_m),
      String(s.break_min ?? 0),
      ...personal,
      comment,
      flag(leader),
      flag(sub),
      flag(far),
      s.billing_note ?? "",
    ];

    // 🔴 現場の配置だけ（貸出・休みは出さない ─ 決定4・5）。隊長を先頭に、あとは並べた順
    const placed = s.assignments
      .filter((a) => a.kind === "site" && a.status === "planned" && a.guard)
      .sort((a, b) => {
        const lead = Number(b.role === "leader") - Number(a.role === "leader");
        return lead !== 0 ? lead : a.position - b.position;
      });

    for (const a of placed) {
      const g = a.guard!;
      const isPartner = g.company?.kind === "partner";
      let personal: [string, string, string];
      let comment = s.plan_comment ?? "";
      if (isPartner) {
        if (!support) partnerGuardMissing = true;
        personal = [support?.staff_code ?? "", support?.guard_no ?? "", support?.name ?? ""];
        // 🔴 どの協力会社かは、現行でも予定コメントに書いている（data-gap-20260917.md §6）
        const companyName = g.company?.name ?? "";
        if (companyName && !comment.includes(companyName)) {
          comment = comment ? `${comment} ${companyName}` : companyName;
        }
      } else {
        personal = [g.staff_code ?? "", g.guard_no ?? "", g.name];
      }
      rows.push({
        shiftId: s.id,
        note: isPartner ? "partner" : null,
        onsiteCancelled: a.onsite_cancelled,
        cells: common(
          dutyFor(a.onsite_cancelled ? ONSITE_CANCEL_KIND[s.work_kind] : s.work_kind),
          personal,
          comment,
          a.role === "leader",
          a.role === "sub",
          a.is_long_distance,
        ),
      });
    }

    // 🔴 足りない人数ぶんは「未割当」の行で出す（個人コード 0・社員名は空）。
    //   18列に人数の列が無いため、行の数が人数を表す（shiftmax-api-analysis.md §3）
    for (let i = placed.length; i < s.headcount; i++) {
      rows.push({
        shiftId: s.id,
        note: "vacant",
        onsiteCancelled: false,
        cells: common(dutyFor(s.work_kind), ["0", "0", ""], s.plan_comment ?? "", false, false, false),
      });
    }
  }

  // ── 時刻の無い休み（会社都合欠勤 10/13・有休・振休 12/10）── 日勤→夜勤の後ろに、この順で置く ──
  for (const o of NO_TIME_OFFS) {
    const guards = absents.filter((a) => a.off_kind === o.offKind).map((a) => a.guard);
    if (guards.length === 0) continue;
    const duty = dutyByKey.get(`${ABSENT_COMPANY.customerStaffCode}:${o.kindLabel}`);
    if (!duty) {
      missing.push({
        siteName: o.label,
        customerName: ABSENT_COMPANY.customerName,
        kindLabel: o.kindLabel,
      });
    }
    for (const g of guards) {
      rows.push({
        shiftId: null,
        note: o.note,
        onsiteCancelled: false,
        cells: [
          date,
          duty?.sm_site_code ?? "",
          duty?.guard_target_no ?? "",
          o.label,
          "",
          "", // 開始時間〜昼休憩は空（べんり君でも空）
          "",
          "",
          "",
          "",
          g.staff_code ?? "",
          g.guard_no ?? "",
          g.name,
          o.comment, // べんり君の「備考」＝予定コメント
          "0",
          "0",
          "0",
          "",
        ],
      });
    }
  }

  // ── 研修（2026-11-10）── 会社都合欠勤の後ろに置く ──────────────
  const trainingMissing: string[] = [];
  // 🔴 番号が引けないことは区分ごとに1回だけ言う（研修・新任）
  const missingDuty = new Set<string>();
  const dutyOf = (k: { customerStaffCode: string; customerName: string; kindLabel: string; label: string }) => {
    const duty = dutyByKey.get(`${k.customerStaffCode}:${k.kindLabel}`);
    if (!duty && !missingDuty.has(k.kindLabel)) {
      missingDuty.add(k.kindLabel);
      missing.push({ siteName: k.label, customerName: k.customerName, kindLabel: k.kindLabel });
    }
    return duty;
  };
  if (trainings.length > 0) {
    for (const t of trainings) {
      const g = t.guard;
      // 🔴 新任教育は現場が無くてもよい（勤務名は「新任教育」・2026-12-11）。時刻は要る
      const newHire = t.is_new_hire;
      // 🔴 現場・時刻が無い研修は出さずに名前を集める（出力を止める）
      if ((!t.duty_site && !newHire) || t.duty_start_h === null || t.duty_end_h === null) {
        trainingMissing.push(g.name);
        continue;
      }
      const duty = dutyOf(newHire ? NEW_HIRE : TRAINING);
      rows.push({
        shiftId: null,
        note: newHire ? "newHire" : "training",
        onsiteCancelled: false,
        cells: [
          date,
          duty?.sm_site_code ?? "",
          duty?.guard_target_no ?? "",
          // 勤務名＝研修をした現場名（べんり君の今の形）／新任は「新任教育」
          newHire ? NEW_HIRE.label : (t.duty_site?.name ?? ""),
          "",
          String(t.duty_start_h),
          String(t.duty_start_m ?? 0),
          String(t.duty_end_h),
          String(t.duty_end_m ?? 0),
          String(t.duty_break_min ?? 0),
          g.staff_code ?? "",
          g.guard_no ?? "",
          g.name,
          newHire ? "" : TRAINING.label, // べんり君の「備考」＝予定コメント
          "0",
          "0",
          "0",
          "",
        ],
      });
    }
  }

  // ── 内勤・管制（2026-12-11）── 研修の後ろに置く ──────────────
  const officeTimeMissing: string[] = [];
  if (offices.length > 0) {
    const duty = dutyOf(OFFICE);
    for (const o of offices) {
      const g = o.guard;
      // 🔴 時刻の無い内勤は出さずに名前を集める（出力を止める）
      if (o.duty_start_h === null || o.duty_end_h === null) {
        officeTimeMissing.push(g.name);
        continue;
      }
      rows.push({
        shiftId: null,
        note: "office",
        onsiteCancelled: false,
        cells: [
          date,
          duty?.sm_site_code ?? "",
          duty?.guard_target_no ?? "",
          OFFICE.label,
          "",
          String(o.duty_start_h),
          String(o.duty_start_m ?? 0),
          String(o.duty_end_h),
          String(o.duty_end_m ?? 0),
          String(o.duty_break_min ?? 0),
          g.staff_code ?? "",
          g.guard_no ?? "",
          g.name,
          "", // 備考は空（9/1 のべんり君）
          "0",
          "0",
          "0",
          "",
        ],
      });
    }
  }

  return {
    date: workDate,
    rows,
    confirmedShifts: shifts.length,
    draftShifts: liveShifts.length - shifts.length,
    missing,
    partnerGuardMissing,
    trainingMissing,
    officeTimeMissing,
  };
}
