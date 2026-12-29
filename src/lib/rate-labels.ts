// 単価の表示名・型・一覧の数字（2026-12-16 に rates.ts から切り出し）。
//
// 🔴 なぜ分けたか：単価表の編集画面（ブラウザ側）でも格子の表示（RateCardGrid）を使うため。
//   rates.ts は "server-only"（DB を読む）なので、ブラウザ側から import できない。
//   ここには DB に触らないもの（名前・型・計算）だけを置く。rates.ts からも同じ名前で使える。

export type RateJob = "traffic" | "train" | "other";
export type RateShift = "day" | "night";
export type RateDayKind = "weekday" | "saturday" | "holiday" | "weekday_saturday" | "all";
export type RateUnit = "person_day" | "hour";

export const RATE_JOB_LABEL: Record<RateJob, string> = {
  traffic: "交通誘導員",
  train: "列車見張員",
  other: "その他",
};
export const RATE_SHIFT_LABEL: Record<RateShift, string> = { day: "日勤", night: "夜勤" };
export const RATE_DAY_KIND_LABEL: Record<RateDayKind, string> = {
  weekday: "平日",
  saturday: "土曜",
  holiday: "休日",
  weekday_saturday: "平日・土曜",
  all: "全日",
};
export const RATE_UNIT_LABEL: Record<RateUnit, string> = { person_day: "人/日", hour: "時間" };

/** snake_case ＝ DB の列と一対一（types.ts の命名規則） */
export type RateCardItem = {
  id: string;
  rate_card_id: string;
  job: RateJob;
  label: string | null;
  shift: RateShift;
  day_kind: RateDayKind;
  is_overtime: boolean;
  unit: RateUnit;
  amount: number;
  sort: number;
};

export type RateCard = {
  id: string;
  name: string;
  terms: string | null;
  status: "active" | "inactive";
  items: RateCardItem[];
};

/** 一覧の数字：日勤・平日・交通誘導・通常・人/日 の金額（設計 §2-1・12/10 変更①） */
export function headlineOf(card: RateCard | undefined): number | null {
  const it = card?.items.find(
    (i) =>
      i.job === "traffic" &&
      i.shift === "day" &&
      i.day_kind === "weekday" &&
      !i.is_overtime &&
      i.unit === "person_day",
  );
  return it ? it.amount : null;
}

// ── 印刷・Excel の一覧で使う12列（2026-12-28）─────────────
export const RATE_LIST_COLUMNS: { job: "traffic" | "train"; shift: RateShift; day: "weekday" | "saturday" | "holiday" }[] =
  (["traffic", "train"] as const).flatMap((job) =>
    (["day", "night"] as const).flatMap((shift) =>
      (["weekday", "saturday", "holiday"] as const).map((day) => ({ job, shift, day })),
    ),
  );

/** 一覧の12列に出す行か（通常・人/日・標準の2職種） */
function isListItem(i: RateCardItem): boolean {
  return i.job !== "other" && !i.is_overtime && i.unit === "person_day";
}

/** 一覧の1マスの金額。「全日」「平日・土曜」の行は、当てはまる曜日すべてに入れる */
export function listAmount(card: RateCard, col: (typeof RATE_LIST_COLUMNS)[number]): number | null {
  const fits = (d: RateDayKind) =>
    d === col.day || d === "all" || (d === "weekday_saturday" && col.day !== "holiday");
  const hits = card.items.filter((i) => isListItem(i) && i.job === col.job && i.shift === col.shift && fits(i.day_kind));
  // 曜日ちょうどの行があれば、まとめの行より優先する
  return (hits.find((i) => i.day_kind === col.day) ?? hits[0])?.amount ?? null;
}

/** 一覧の12列に出ない単価（残業・時間単価・その他の職種）があるか */
export function hasMoreThanList(card: RateCard): boolean {
  return card.items.some((i) => !isListItem(i));
}
