# -*- coding: utf-8 -*-
"""data/ 폴더의 parquet 6개로 SQLite 데이터베이스(my_data.db)를 다시 만든다.

    python -X utf8 tools/build_my_db.py                 # data/ → my_data.db
    python -X utf8 tools/build_my_db.py <data폴더> <db파일>

- data/ 는 읽기만 한다. 앱은 지금처럼 data/*.parquet 을 읽는다 (이 DB는 앱이 쓰지 않는다).
- 기본 키 · 외래 키 · 컬럼 타입은 아래 TABLES 에 적은 대로 만든다. 날짜는 'YYYY-MM-DD' 글자, 월은 'YYYY-MM' 글자.
- 넣은 뒤 SQLite 가 직접 외래 키를 검사(PRAGMA foreign_key_check)하고, 테이블마다
  원본 행 수 · DB 행 수 · 외래 키를 어기는 행 수를 찍는다. 하나라도 어긋나면 종료 코드 1.
"""
import os
import sqlite3
import sys

import duckdb

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# 넣는 순서 = 부모 테이블 먼저
TABLES = {
    "stores": """
        store_id      TEXT PRIMARY KEY,
        store_name    TEXT NOT NULL,
        store_type    TEXT NOT NULL CHECK (store_type IN ('직영', '가맹')),
        region        TEXT NOT NULL,
        open_date     TEXT NOT NULL,              -- YYYY-MM-DD
        close_date    TEXT,                       -- 영업 중이면 NULL
        area_m2       INTEGER,
        royalty_rate  REAL                        -- 직영점은 NULL
    """,
    "products": """
        product_id    TEXT PRIMARY KEY,
        product_name  TEXT NOT NULL,
        category      TEXT NOT NULL,
        temperature   TEXT,                       -- 디저트는 NULL
        list_price    INTEGER NOT NULL,           -- 부가세 포함
        recipe_cost   INTEGER NOT NULL,           -- 표준 원가(한 잔)
        launch_date   TEXT,
        end_date      TEXT,
        season_months TEXT
    """,
    "budgets": """
        budget_month  TEXT NOT NULL,              -- YYYY-MM
        store_id      TEXT NOT NULL REFERENCES stores(store_id),
        account_code  TEXT NOT NULL,              -- 계정 마스터가 없어 외래 키 없음
        account_name  TEXT NOT NULL,
        budget_amount INTEGER NOT NULL,
        PRIMARY KEY (budget_month, store_id, account_code)
    """,
    "journal_entries": """
        je_id             TEXT PRIMARY KEY,
        je_date           TEXT NOT NULL,          -- 전기일 YYYY-MM-DD
        fiscal_period     TEXT NOT NULL,          -- 회계기간 YYYY-MM (보고 기준)
        je_type           TEXT NOT NULL,
        source            TEXT NOT NULL,
        ref_doc_no        TEXT,                   -- 유일하지 않다
        description       TEXT,
        reversal_of_je_id TEXT REFERENCES journal_entries(je_id) DEFERRABLE INITIALLY DEFERRED
    """,
    "journal_lines": """
        je_id         TEXT NOT NULL REFERENCES journal_entries(je_id),
        line_no       INTEGER NOT NULL,
        account_code  TEXT NOT NULL,
        account_name  TEXT NOT NULL,
        store_id      TEXT NOT NULL REFERENCES stores(store_id),
        debit_amount  INTEGER,
        credit_amount INTEGER,
        PRIMARY KEY (je_id, line_no),
        CHECK ((debit_amount IS NULL) <> (credit_amount IS NULL))   -- 차변 · 대변 중 정확히 하나
    """,
    "menu_sales": """
        sales_month   TEXT NOT NULL,              -- YYYY-MM
        store_id      TEXT NOT NULL REFERENCES stores(store_id),
        product_id    TEXT NOT NULL REFERENCES products(product_id),
        qty           INTEGER NOT NULL,
        net_sales     INTEGER NOT NULL,           -- 부가세 별도
        cost_amount   INTEGER NOT NULL,           -- 배분 원가
        PRIMARY KEY (sales_month, store_id, product_id)
    """,
}
INDEXES = [
    "CREATE INDEX ix_lines_store ON journal_lines(store_id)",
    "CREATE INDEX ix_entries_period ON journal_entries(fiscal_period)",
    "CREATE INDEX ix_budgets_store ON budgets(store_id)",
    "CREATE INDEX ix_menu_product ON menu_sales(product_id)",
]


def build(data_dir, db_path):
    if os.path.exists(db_path):
        os.remove(db_path)
    duck = duckdb.connect()
    db = sqlite3.connect(db_path)
    db.execute("PRAGMA foreign_keys = ON")
    for t, cols in TABLES.items():
        db.execute(f"CREATE TABLE {t} ({cols})")

    src_rows = {}
    with db:                                         # 한 트랜잭션으로 넣는다
        db.execute("PRAGMA defer_foreign_keys = ON")  # 자기 참조(역분개)는 커밋 때 한 번에 검사
        for t in TABLES:
            path = os.path.join(data_dir, f"{t}.parquet").replace("\\", "/")
            names = [r[1] for r in db.execute(f"PRAGMA table_info({t})")]   # (cid, name, type, …)
            # 날짜는 글자로, 나머지는 그대로. 컬럼 순서는 DB 정의를 따른다.
            types = {r[0]: r[1] for r in duck.execute(f"DESCRIBE SELECT * FROM read_parquet('{path}')").fetchall()}
            missing = [n for n in names if n not in types]
            if missing:
                raise ValueError(f"{t}.parquet 에 없는 컬럼: {missing}")
            sel = ", ".join(f"strftime({n}, '%Y-%m-%d') AS {n}" if types[n] == "DATE" else n for n in names)
            rows = duck.execute(f"SELECT {sel} FROM read_parquet('{path}')").fetchall()
            src_rows[t] = len(rows)
            db.executemany(f"INSERT INTO {t} ({', '.join(names)}) VALUES ({', '.join('?' * len(names))})", rows)
    for sql in INDEXES:
        db.execute(sql)
    db.commit()

    report = []
    for t in TABLES:
        n_db = db.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
        n_fk = len(db.execute(f"PRAGMA foreign_key_check({t})").fetchall())
        report.append((t, src_rows[t], n_db, n_fk))
    ok_integrity = db.execute("PRAGMA integrity_check").fetchone()[0]
    db.execute("VACUUM")
    db.close()
    return report, ok_integrity


def main():
    data_dir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "data")
    db_path = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, "my_data.db")
    report, integrity = build(data_dir, db_path)
    print(f"{'테이블':18s} {'원본 행':>9s} {'DB 행':>9s} {'외래 키 위반':>10s}")
    bad = False
    for t, n_src, n_db, n_fk in report:
        print(f"{t:18s} {n_src:9,d} {n_db:9,d} {n_fk:10,d}")
        bad |= n_src != n_db or n_fk > 0
    print(f"integrity_check: {integrity} · 파일 {os.path.getsize(db_path) / 1024 / 1024:.1f} MB → {db_path}")
    sys.exit(1 if bad or integrity != "ok" else 0)


if __name__ == "__main__":
    main()
