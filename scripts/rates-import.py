"""取引先単価の移し替え SQL を作る（2026-12-11）。

設計：docs/unit-price-design.md §4・§4-2

入力：local/rates/source.json（④単価まとめ一覧表を読んで起こしたもの・Git に入れない）
      local/rates/aliases.json（任意。一覧表の名前 → システムの得意先名・現場名の読み替え）
出力：local/rates/match-customers.sql・match-sites.sql … 突き合わせの確認（読むだけ）。本番の SQL Editor で1本ずつ流す
      （SQL Editor は最後の問い合わせの結果しか出さないので2本に分ける）
      local/rates/import.sql  … 単価表・中身・割り当てを入れる。本物の単価表が1枚でもあれば止まる

🔴 このスクリプト自体には取引先名も単価も書かない（受領資料と同じ扱い）。値は local/ だけに置く。
🔴 開始日が分からない割り当ては 2000-01-01（メモに元の書き方を残す ─ 12/11 決定）。

使い方：python -I scripts/rates-import.py
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOCAL = os.path.join(ROOT, "local", "rates")
UNKNOWN_FROM = "2000-01-01"
UNKNOWN_NOTE = "開始日不明（一覧表から移し替え）"

# 名前の揺れを吸収する（全角半角・㈱／株式会社・空白・中黒）。match.sql と import.sql で同じ式を使う
def norm_sql(expr: str) -> str:
    return (
        f"regexp_replace(normalize({expr}, NFKC), "
        r"'(株式会社|有限会社|\(株\)|\(有\)|[[:space:]]|・|様$)', '', 'g')"
    )


def q(s):
    if s is None:
        return "null"
    return "'" + str(s).replace("'", "''") + "'"


def expand(card: dict) -> list[dict]:
    """単価表の形ごとの書き方を「1行1マス」に広げる"""
    items: list[dict] = []
    form = card["form"]

    def add(job, shift, day_kind, amount, overtime=False, unit="person_day", label=None):
        items.append(dict(job=job, label=label, shift=shift, day_kind=day_kind,
                          is_overtime=overtime, unit=unit, amount=amount))

    blocks = [("traffic", "day", "t_day"), ("traffic", "night", "t_night"),
              ("train", "day", "r_day"), ("train", "night", "r_night")]
    if form == "std16":
        # 平日・土曜・休日（人/日）＋残業（時間・曜日を分けない）
        for job, shift, key in blocks:
            wd, sat, hol, ot = card[key]
            add(job, shift, "weekday", wd)
            add(job, shift, "saturday", sat)
            add(job, shift, "holiday", hol)
            add(job, shift, "all", ot, overtime=True, unit="hour")
    elif form == "std24":
        # 曜日ごとに残業（時間）
        for job, shift, key in blocks:
            wd, owd, sat, osat, hol, ohol = card[key]
            for dk, amt, ot in (("weekday", wd, owd), ("saturday", sat, osat), ("holiday", hol, ohol)):
                add(job, shift, dk, amt)
                add(job, shift, dk, ot, overtime=True, unit="hour")
    elif form == "wh":
        # 平日・休日だけ（東急軌道工業）
        for job, shift, key in blocks:
            wd, owd, hol, ohol = card[key]
            add(job, shift, "weekday", wd)
            add(job, shift, "weekday", owd, overtime=True, unit="hour")
            add(job, shift, "holiday", hol)
            add(job, shift, "holiday", ohol, overtime=True, unit="hour")
    elif form == "weekday_only":
        for job, shift, key in blocks:
            wd, owd = card[key]
            add(job, shift, "weekday", wd)
            add(job, shift, "weekday", owd, overtime=True, unit="hour")
    elif form == "keikyu":
        # 京急の表：誘導員A・B・列車監視員…（職種は「その他」＋名前）× 平日／休日 × 日勤／夜勤 × 通常／時間外
        rows = card["rows"]
        for i, label in enumerate(card["labels"]):
            for prefix, dk in (("wd", "weekday"), ("hol", "holiday")):
                add("other", "day", dk, rows[f"{prefix}_day"][i], label=label)
                add("other", "night", dk, rows[f"{prefix}_night"][i], label=label)
                add("other", "day", dk, rows[f"{prefix}_ot_day"][i], overtime=True, unit="hour", label=label)
                add("other", "night", dk, rows[f"{prefix}_ot_night"][i], overtime=True, unit="hour", label=label)
    elif form == "headline":
        add("traffic", "day", "weekday", card["amount"])
    elif form == "other":
        for it in card["items"]:
            add("other", it["shift"], it["day_kind"], it["amount"], unit=it["unit"], label=it["label"])
    else:
        raise ValueError(f"知らない形です: {form}")
    return items


def main() -> int:
    with open(os.path.join(LOCAL, "source.json"), encoding="utf-8") as f:
        src = json.load(f)
    aliases = {"customers": {}, "sites": {}}
    alias_path = os.path.join(LOCAL, "aliases.json")
    if os.path.exists(alias_path):
        with open(alias_path, encoding="utf-8") as f:
            aliases.update(json.load(f))

    cards = src["cards"]
    assigns = src["assignments"]
    for a in assigns:
        if a["card"] not in cards:
            raise ValueError(f"割り当てが知らない表を指しています: {a['card']}")

    def cust_name(a):
        return aliases["customers"].get(a["customer"], a["customer"])

    def site_name(a):
        key = f"{a['customer']}|{a['site']}"
        return aliases["sites"].get(key, a["site"])

    # ── match.sql（読むだけ）──────────────────────────────
    cust_names = sorted({cust_name(a) for a in assigns})
    site_pairs = sorted({(cust_name(a), site_name(a)) for a in assigns if a.get("site")})
    nc = norm_sql("c.name")
    ns = norm_sql("s.name")
    match_customers = f"""-- 取引先単価の移し替え：突き合わせの確認①取引先（読むだけ・何も変えない）
-- 生成：scripts/rates-import.py（{len(cust_names)} 社・{len(site_pairs)} 現場）
-- 結果の「判定」が 一致 以外のものを、aliases.json で読み替えるか、得意先・現場を足すかを決める

with src(name) as (values
  {",\n  ".join(f"({q(n)})" for n in cust_names)}
), hit as (
  select s.name as src_name, c.id, c.name as customer_name,
         ({norm_sql('s.name')} = {nc}) as exact
    from src s
    left join public.customers c
      on {nc} = {norm_sql('s.name')}
      or {nc} like '%' || {norm_sql('s.name')} || '%'
      or {norm_sql('s.name')} like '%' || {nc} || '%'
)
select src_name as 一覧表の名前,
       case when bool_or(exact) and count(*) filter (where exact) = 1 then '一致'
            when count(*) filter (where exact) > 1 then '一致が複数'
            when count(id) = 0 then '無し'
            else '候補あり' end as 判定,
       string_agg(customer_name, ' ／ ' order by exact desc, customer_name) as システムの得意先
  from hit
 group by src_name
 order by 2, 1;
"""
    match_sites = f"""-- 取引先単価の移し替え：突き合わせの確認②現場（読むだけ・取引先が一致したものだけ見る）
with src(customer, site) as (values
  {",\n  ".join(f"({q(c)}, {q(s)})" for c, s in site_pairs)}
), cust as (
  select src.customer, src.site, c.id as customer_id
    from src
    join public.customers c on {nc} = {norm_sql('src.customer')}
), hit as (
  select cust.customer, cust.site, s.name as site_name, ({ns} = {norm_sql('cust.site')}) as exact
    from cust
    left join public.sites s
      on s.customer_id = cust.customer_id
     and ({ns} = {norm_sql('cust.site')}
          or {ns} like '%' || {norm_sql('cust.site')} || '%'
          or {norm_sql('cust.site')} like '%' || {ns} || '%')
)
select customer as 取引先, site as 一覧表の現場,
       case when count(*) filter (where exact) = 1 then '一致'
            when count(*) filter (where exact) > 1 then '一致が複数'
            when count(site_name) = 0 then '無し'
            else '候補あり' end as 判定,
       string_agg(site_name, ' ／ ' order by exact desc, site_name) as システムの現場
  from hit
 group by customer, site
 order by 3, 1, 2;
"""
    for name, body in (("match-customers.sql", match_customers), ("match-sites.sql", match_sites)):
        with open(os.path.join(LOCAL, name), "w", encoding="utf-8", newline="\n") as f:
            f.write(body)

    # ── import.sql ─────────────────────────────────────────
    lines = [
        "-- 取引先単価の移し替え（生成：scripts/rates-import.py）",
        "-- 🔴 本物の単価表（名前が「ダミー」で始まらないもの）が1枚でもあれば止まる＝2回流しても二重にならない",
        "-- 🔴 取引先・現場が一致しなかった割り当ては入れずに、最後の問い合わせで一覧にする",
        "begin;",
        "",
        "do $$ begin",
        "  if exists (select 1 from public.rate_cards where name not like 'ダミー%') then",
        "    raise exception '単価表がもう入っています。移し替えは1回だけです';",
        "  end if;",
        "end $$;",
        "",
        "insert into public.rate_cards (name, terms) values",
        ",\n".join(f"  ({q(c['name'])}, {q(c.get('terms'))})" for c in cards.values()) + ";",
        "",
        "insert into public.rate_card_items (rate_card_id, job, label, shift, day_kind, is_overtime, unit, amount, sort)",
        "select rc.id, v.job, v.label, v.shift, v.day_kind, v.is_overtime, v.unit, v.amount, v.sort",
        "  from (values",
    ]
    item_rows = []
    total_items = 0
    for c in cards.values():
        for i, it in enumerate(expand(c), start=1):
            total_items += 1
            item_rows.append(
                f"    ({q(c['name'])}, {q(it['job'])}, {q(it['label'])}, {q(it['shift'])}, {q(it['day_kind'])}, "
                f"{'true' if it['is_overtime'] else 'false'}, {q(it['unit'])}, {it['amount']}, {i})"
            )
    lines.append(",\n".join(item_rows))
    lines += [
        "  ) v(card, job, label, shift, day_kind, is_overtime, unit, amount, sort)",
        "  join public.rate_cards rc on rc.name = v.card;",
        "",
        "create temp table src_assign (customer text, site text, card text, effective_from date, note text) on commit drop;",
        "insert into src_assign values",
    ]
    assign_rows = []
    for a in assigns:
        frm = a.get("from") or UNKNOWN_FROM
        note = a.get("note")
        if not a.get("from"):
            note = UNKNOWN_NOTE + (f"・{note}" if note else "")
        assign_rows.append(
            f"  ({q(cust_name(a))}, {q(site_name(a) if a.get('site') else None)}, "
            f"{q(cards[a['card']]['name'])}, {q(frm)}, {q(note)})"
        )
    lines.append(",\n".join(assign_rows) + ";")
    nsrc_c = norm_sql("sa.customer")
    nsrc_s = norm_sql("sa.site")
    lines += [
        "",
        "-- 取引先は名前の正規化で一致したもの。🔴 システムに同じ取引先が2件あれば両方に付ける（12/11 柴山）。",
        "-- 現場はその取引先の現場の中で1件に決まるものだけ（候補止まり・取り合いは付けない）",
        "create temp table resolved on commit drop as",
        "select sa.*, c.id as customer_id",
        "  from src_assign sa",
        f"  left join public.customers c on {nc} = {nsrc_c};",
        "",
        "alter table resolved add column site_id uuid;",
        "update resolved r set site_id = (",
        f"  select s.id from public.sites s where s.customer_id = r.customer_id and {ns} = {norm_sql('r.site')}",
        f"   and (select count(*) from public.sites s2 where s2.customer_id = r.customer_id and {norm_sql('s2.name')} = {norm_sql('r.site')}) = 1",
        ") where r.site is not null and r.customer_id is not null;",
        "",
        "insert into public.rate_assignments (customer_id, site_id, rate_card_id, effective_from, note)",
        "select r.customer_id, r.site_id, rc.id, r.effective_from, r.note",
        "  from resolved r",
        "  join public.rate_cards rc on rc.name = r.card",
        " where r.customer_id is not null",
        "   and (r.site is null or r.site_id is not null);",
        "",
        "-- 確認：入った件数と、入らなかった割り当て",
        "select (select count(*) from public.rate_cards where name not like 'ダミー%') as cards,",
        "       (select count(*) from public.rate_card_items i join public.rate_cards c on c.id = i.rate_card_id",
        "         where c.name not like 'ダミー%') as items,",
        "       (select count(*) from public.rate_assignments a join public.rate_cards c on c.id = a.rate_card_id",
        "         where c.name not like 'ダミー%') as assignments,",
        "       (select count(*) from resolved where customer_id is null or (site is not null and site_id is null)) as skipped;",
        "",
        "select customer as 取引先, site as 現場, card as 単価表,",
        "       case when customer_id is null then '取引先が見つからない' else '現場が見つからない' end as 理由",
        "  from resolved",
        " where customer_id is null or (site is not null and site_id is null)",
        " order by 4, 1, 2;",
        "",
        "commit;",
    ]
    with open(os.path.join(LOCAL, "import.sql"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")

    print(f"単価表 {len(cards)} 枚・中身 {total_items} 行・割り当て {len(assigns)} 行")
    print(f"突き合わせ：取引先 {len(cust_names)} 社・現場 {len(site_pairs)} 件")
    print("出力：local/rates/match-customers.sql・match-sites.sql・import.sql")
    return 0


if __name__ == "__main__":
    sys.exit(main())
