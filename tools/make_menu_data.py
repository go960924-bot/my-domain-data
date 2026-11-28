# -*- coding: utf-8 -*-
"""
가상 커피 · 음료 브랜드의 메뉴(products)와 직영점 메뉴별 월 판매(menu_sales)를 만든다. (수업용 합성 데이터)

실행:  python -X utf8 tools/make_menu_data.py      (tools/make_data.py 를 먼저 돌려 data/*.csv 가 있어야 한다)
출력:  data/products.csv · data/menu_sales.csv 와 같은 이름의 .parquet

장부와 맞추는 방법
- 직영점 · 월마다 목표 매출 = 4110 실적, 목표 원가 = 5110 실적 (역분개 전표와 그 원 전표는 뺀 값 — metrics/ 정의서와 같은 기준)
- 메뉴별 판매 잔 수를 만들고, 매출은 «잔 수 × 부가세 뺀 판매가» 비중으로, 원가는 «잔 수 × 잔당 레시피 원가» 비중으로
  목표 금액을 원 단위까지 나눈다(나머지는 큰 몫부터 1원씩).
- 장부 쪽이 취소만 되고 다시 발행되지 않아 4110 또는 5110 이 비어 있는 달은, 취소된 원 전표 금액을 POS 금액으로 쓴다.
  그런 달은 메뉴 합계와 장부가 다르다.
"""
import calendar
import os
import random
from datetime import date

import duckdb

SEED = 20251232
rng = random.Random(SEED)
BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(BASE, "data")

# id, 이름, 분류, 온도, 판매가(부가세 포함), 잔당 레시피 원가, 인기 가중치, 출시일, 판매 종료일, 판매 월(계절 메뉴)
PRODUCTS = [
    ("P001", "아메리카노", "커피", "HOT", 1800, 430, 9.0, None, None, None),
    ("P002", "아이스 아메리카노", "커피", "ICED", 2000, 490, 16.0, None, None, None),
    ("P003", "대용량 아이스 아메리카노", "커피", "ICED", 3000, 820, 6.0, None, None, None),
    ("P004", "카페라떼", "커피", "HOT", 2800, 840, 4.0, None, None, None),
    ("P005", "아이스 카페라떼", "커피", "ICED", 3000, 900, 6.5, None, None, None),
    ("P006", "바닐라라떼", "커피", "ICED", 3300, 1020, 4.0, None, None, None),
    ("P007", "연유라떼", "커피", "ICED", 3500, 1120, 3.5, "2025-04-01", None, None),
    ("P008", "콜드브루", "커피", "ICED", 3300, 760, 3.0, None, None, None),
    ("P009", "초코라떼", "논커피", "ICED", 3500, 1180, 2.5, None, None, None),
    ("P010", "녹차라떼", "논커피", "ICED", 3500, 1160, 2.0, None, None, None),
    ("P011", "고구마라떼", "논커피", "HOT", 3500, 1220, 2.5, None, None, (10, 11, 12, 1, 2)),
    ("P012", "복숭아 아이스티", "티", "ICED", 2500, 560, 4.0, None, None, None),
    ("P013", "유자차", "티", "HOT", 3000, 960, 2.0, None, None, None),
    ("P014", "캐모마일", "티", "HOT", 2500, 470, 1.0, None, "2025-08-31", None),
    ("P015", "레몬에이드", "에이드", "ICED", 3500, 1010, 2.0, None, None, None),
    ("P016", "자몽에이드", "에이드", "ICED", 3800, 1170, 1.5, None, None, None),
    ("P017", "딸기 스무디", "스무디·빙수", "ICED", 4300, 1620, 1.5, None, None, (1, 2, 3, 4, 5)),
    ("P018", "망고 스무디", "스무디·빙수", "ICED", 4300, 1540, 1.5, None, None, None),
    ("P019", "팥빙수", "스무디·빙수", "ICED", 5500, 2150, 2.0, None, None, (6, 7, 8, 9)),
    ("P020", "버터 크루아상", "디저트", "", 2500, 1150, 1.5, None, None, None),
    ("P021", "치즈케이크", "디저트", "", 4000, 1780, 1.0, None, None, None),
    ("P022", "초코칩 쿠키", "디저트", "", 1800, 680, 1.5, None, None, None),
]
SUMMER = {5: 1.15, 6: 1.35, 7: 1.55, 8: 1.6, 9: 1.3, 10: 1.0}
WINTER = {11: 1.25, 12: 1.45, 1: 1.55, 2: 1.45, 3: 1.2}


def available(p, y, m):
    _, _, _, _, _, _, _, launch, end, months = p
    first, last = date(y, m, 1), date(y, m, calendar.monthrange(y, m)[1])
    if launch and date.fromisoformat(launch) > last:
        return False
    if end and date.fromisoformat(end) < first:
        return False
    if months and m not in months:
        return False
    return True


def season(p, m):
    temp = p[3]
    if temp == "ICED":
        return SUMMER.get(m, 0.8)
    if temp == "HOT":
        return WINTER.get(m, 0.7 if m in (6, 7, 8) else 0.95)
    return 1.0


def allocate(total, weights):
    """total(정수)을 weights 비중으로 원 단위까지 나눈다. 합은 정확히 total."""
    s = sum(weights)
    raw = [total * w / s for w in weights]
    out = [int(r // 1) for r in raw]
    rest = total - sum(out)
    order = sorted(range(len(raw)), key=lambda i: raw[i] - out[i], reverse=True)
    for i in order[:rest]:
        out[i] += 1
    return out


def targets():
    con = duckdb.connect()
    for t in ("stores", "journal_entries", "journal_lines"):
        con.execute(f"CREATE VIEW {t} AS SELECT * FROM read_csv('{os.path.join(DATA, t + '.csv').replace(chr(92), '/')}', header=true, all_varchar=true)")
    rows = con.execute("""
        WITH l AS (
          SELECT l.store_id, e.fiscal_period AS m, l.account_code AS ac,
                 COALESCE(TRY_CAST(l.credit_amount AS BIGINT), 0) - COALESCE(TRY_CAST(l.debit_amount AS BIGINT), 0) AS cr,
                 e.reversal_of_je_id IS NOT NULL AS is_rev,
                 e.je_id IN (SELECT reversal_of_je_id FROM journal_entries WHERE reversal_of_je_id IS NOT NULL) AS is_orig
          FROM journal_lines l JOIN journal_entries e ON e.je_id = l.je_id
          JOIN stores s ON s.store_id = l.store_id
          WHERE s.store_type = '직영' AND l.account_code IN ('4110', '5110'))
        SELECT store_id, m,
               SUM(cr) FILTER (WHERE ac = '4110' AND NOT is_rev AND NOT is_orig) AS s_book,
               -SUM(cr) FILTER (WHERE ac = '5110' AND NOT is_rev AND NOT is_orig) AS c_book,
               SUM(cr) FILTER (WHERE ac = '4110' AND is_orig) AS s_orig,
               -SUM(cr) FILTER (WHERE ac = '5110' AND is_orig) AS c_orig
        FROM l GROUP BY 1, 2 ORDER BY 1, 2""").fetchall()
    out = []
    for sid, m, s_book, c_book, s_orig, c_orig in rows:
        s = s_book if s_book else s_orig
        c = c_book if c_book else c_orig
        if s and c:
            out.append((sid, m, int(s), int(c), bool(s_book) and bool(c_book)))
    return out


def main():
    tg = targets()
    store_taste = {}
    sales = []
    for sid, per, S, C, matched in tg:
        y, m = map(int, per.split("-"))
        if sid not in store_taste:
            store_taste[sid] = {p[0]: rng.lognormvariate(0, 0.18) for p in PRODUCTS}
        avail = [p for p in PRODUCTS if available(p, y, m)]
        net = {p[0]: p[4] / 1.1 for p in avail}
        w = {p[0]: p[6] * season(p, m) * store_taste[sid][p[0]] * rng.lognormvariate(0, 0.06) for p in avail}
        avg_price = sum(w[k] * net[k] for k in w) / sum(w.values())
        cups = S / avg_price / rng.uniform(0.97, 1.0)          # 할인 · 쿠폰 몇 %
        share = sum(w.values())
        qty = {k: max(1, round(cups * w[k] / share)) for k in w}
        ids = [p[0] for p in avail]
        ns = allocate(S, [qty[k] * net[k] for k in ids])
        cost = {p[0]: p[5] for p in avail}
        cs = allocate(C, [qty[k] * cost[k] for k in ids])
        for k, a, b in zip(ids, ns, cs):
            sales.append((per, sid, k, qty[k], a, b))

    os.makedirs(DATA, exist_ok=True)
    import csv
    with open(os.path.join(DATA, "products.csv"), "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["product_id", "product_name", "category", "temperature", "list_price", "recipe_cost", "launch_date", "end_date", "season_months"])
        for p in PRODUCTS:
            w.writerow([p[0], p[1], p[2], p[3] or "", p[4], p[5], p[7] or "", p[8] or "",
                        "-".join(str(x) for x in p[9]) if p[9] else ""])
    with open(os.path.join(DATA, "menu_sales.csv"), "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["sales_month", "store_id", "product_id", "qty", "net_sales", "cost_amount"])
        w.writerows(sales)

    con = duckdb.connect()
    types = {
        "products": {"product_id": "VARCHAR", "product_name": "VARCHAR", "category": "VARCHAR", "temperature": "VARCHAR",
                     "list_price": "INTEGER", "recipe_cost": "INTEGER", "launch_date": "DATE", "end_date": "DATE",
                     "season_months": "VARCHAR"},
        "menu_sales": {"sales_month": "VARCHAR", "store_id": "VARCHAR", "product_id": "VARCHAR", "qty": "INTEGER",
                       "net_sales": "BIGINT", "cost_amount": "BIGINT"},
    }
    for t, cols in types.items():
        src = os.path.join(DATA, t + ".csv").replace("\\", "/")
        dst = os.path.join(DATA, t + ".parquet").replace("\\", "/")
        con.execute(f"COPY (SELECT * FROM read_csv('{src}', header=true, columns={cols!r}, nullstr='')) TO '{dst}' (FORMAT parquet)")
    print(f"products: {len(PRODUCTS)} rows")
    print(f"menu_sales: {len(sales):,} rows")
    print(f"store-months: {len(tg):,} (장부와 원 단위까지 같음 {sum(1 for t in tg if t[4]):,})")


if __name__ == "__main__":
    main()
