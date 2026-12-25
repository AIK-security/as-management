// 「新しく登録した取引先か」を1か所で決める（2026-12-25 柴山）。
//
// 🔴 取引先マスタは最初の一括取り込み（2026-10-02・10-05）で昔の会社も約600社入っている。
//   一覧はふだん「配置がある取引先」に絞っているが、それだけだと登録したばかりの会社が出てこない。
//   取り込みより後に登録した会社は、配置が無くても出す。
// 🔴 昔の会社をまた一括で足すことがあれば、この日付を見直す（足した分が全部出てしまう）
const NEW_SINCE = Date.parse("2026-10-06T00:00:00+09:00");

/** createdAt は customers.created_at。形が一定でないので文字列では比べない */
export function isNewCustomer(createdAt: string): boolean {
  return Date.parse(createdAt) >= NEW_SINCE;
}
