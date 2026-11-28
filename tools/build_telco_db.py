"""csv/ 폴더의 CSV 12개로 SQLite 데이터베이스(telco.db)를 다시 만든다.

    python -X utf8 tools/build_telco_db.py            # csv/ → telco.db
    python -X utf8 tools/build_telco_db.py <csv폴더> <db파일>

설계
- 타입: 정수 INTEGER · 소수 REAL · 날짜/시각/연월은 ISO 문자열 TEXT · true/false 는 INTEGER 0/1 (CHECK)
- STRICT 테이블이라 정한 타입과 다른 값은 들어가지 않는다
- 빈 칸은 NULL 허용 컬럼(customers.churn_date · visitor_id · campaign_id, sessions.campaign_id, csat_survey.comment)에서만 NULL.
  그 밖의 컬럼에 빈 칸이 오면 멈춘다
- CSV 헤더가 아래 정의와 다르면 멈춘다 (새 CSV의 칸이 바뀌었는지 먼저 확인하라는 뜻)
- visitor_id 는 외래 키로 걸지 않는다: 가리킬 유일한 방문자 테이블이 없다

새 DB는 임시 파일에 만들고, 행 수와 외래 키 검사를 통과했을 때만 기존 파일을 바꾼다.
검사를 통과하지 못하면 기존 DB는 그대로 두고 <db파일>.failed 를 남긴 뒤 종료 코드 1로 끝난다.
"""
import csv
import os
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

# 컬럼: (이름, 타입, NULL 허용). 타입 BOOL 은 INTEGER 0/1 로 넣는다.
TABLES = {
    "campaigns": {
        "cols": [("campaign_id", "TEXT", False), ("campaign_name", "TEXT", False), ("acquisition_channel", "TEXT", False),
                 ("objective", "TEXT", False), ("start_date", "TEXT", False), ("end_date", "TEXT", False),
                 ("target_segment", "TEXT", False), ("total_budget", "INTEGER", False)],
        "pk": ["campaign_id"], "fk": [],
    },
    "agents": {
        "cols": [("agent_id", "TEXT", False), ("team", "TEXT", False), ("hire_date", "TEXT", False),
                 ("job_satisfaction", "REAL", False), ("burnout_score", "REAL", False), ("training_hours", "REAL", False),
                 ("is_resigned", "BOOL", False)],
        "pk": ["agent_id"], "fk": [],
    },
    "experiments": {
        "cols": [("experiment_id", "TEXT", False), ("experiment_name", "TEXT", False), ("hypothesis", "TEXT", False),
                 ("target_funnel_step", "TEXT", False), ("primary_metric", "TEXT", False), ("guardrail_metric", "TEXT", False),
                 ("start_date", "TEXT", False), ("end_date", "TEXT", False)],
        "pk": ["experiment_id"], "fk": [],
    },
    "customers": {
        "cols": [("customer_id", "TEXT", False), ("customer_name", "TEXT", False), ("visitor_id", "TEXT", True),
                 ("signup_date", "TEXT", False), ("acquisition_channel", "TEXT", False), ("campaign_id", "TEXT", True),
                 ("plan_type", "TEXT", False), ("monthly_fee", "INTEGER", False), ("age_group", "TEXT", False),
                 ("region", "TEXT", False), ("device_os", "TEXT", False), ("is_churned", "BOOL", False),
                 ("churn_date", "TEXT", True)],
        "pk": ["customer_id"], "fk": [("campaign_id", "campaigns", "campaign_id")],
    },
    "usage_monthly": {
        "cols": [("customer_id", "TEXT", False), ("year_month", "TEXT", False), ("data_gb", "REAL", False),
                 ("voice_min", "INTEGER", False), ("sms_count", "INTEGER", False), ("billing_amount", "INTEGER", False),
                 ("app_login_count", "INTEGER", False), ("service_count", "INTEGER", False), ("is_active", "BOOL", False)],
        "pk": ["customer_id", "year_month"], "fk": [("customer_id", "customers", "customer_id")],
    },
    "support_tickets": {
        "cols": [("ticket_id", "TEXT", False), ("customer_id", "TEXT", False), ("agent_id", "TEXT", False),
                 ("created_date", "TEXT", False), ("contact_channel", "TEXT", False), ("ticket_category", "TEXT", False),
                 ("duration_min", "INTEGER", False), ("resolution_hours", "REAL", False), ("status", "TEXT", False),
                 ("is_recontact", "BOOL", False)],
        "pk": ["ticket_id"], "fk": [("customer_id", "customers", "customer_id"), ("agent_id", "agents", "agent_id")],
    },
    "csat_survey": {
        "cols": [("survey_id", "TEXT", False), ("ticket_id", "TEXT", False), ("customer_id", "TEXT", False),
                 ("survey_date", "TEXT", False), ("csat", "INTEGER", False), ("nps", "INTEGER", False),
                 ("comment", "TEXT", True)],
        "pk": ["survey_id"], "unique": [["ticket_id"]],
        "fk": [("ticket_id", "support_tickets", "ticket_id"), ("customer_id", "customers", "customer_id")],
    },
    "voc": {
        "cols": [("voc_id", "TEXT", False), ("customer_id", "TEXT", False), ("received_date", "TEXT", False),
                 ("contact_channel", "TEXT", False), ("voc_type", "TEXT", False), ("voc_category", "TEXT", False),
                 ("content", "TEXT", False), ("sentiment", "TEXT", False)],
        "pk": ["voc_id"], "fk": [("customer_id", "customers", "customer_id")],
    },
    "ad_spend": {
        "cols": [("campaign_id", "TEXT", False), ("spend_date", "TEXT", False), ("impressions", "INTEGER", False),
                 ("clicks", "INTEGER", False), ("spend", "INTEGER", False)],
        "pk": ["campaign_id", "spend_date"], "fk": [("campaign_id", "campaigns", "campaign_id")],
    },
    "sessions": {
        "cols": [("session_id", "TEXT", False), ("visitor_id", "TEXT", False), ("session_date", "TEXT", False),
                 ("acquisition_channel", "TEXT", False), ("campaign_id", "TEXT", True), ("device", "TEXT", False),
                 ("is_first_visit", "BOOL", False), ("duration_sec", "INTEGER", False)],
        "pk": ["session_id"], "fk": [("campaign_id", "campaigns", "campaign_id")],
    },
    "funnel_events": {
        "cols": [("event_id", "TEXT", False), ("visitor_id", "TEXT", False), ("session_id", "TEXT", False),
                 ("event_timestamp", "TEXT", False), ("event_date", "TEXT", False), ("funnel_step", "TEXT", False),
                 ("step_order", "INTEGER", False)],
        "pk": ["event_id"], "fk": [("session_id", "sessions", "session_id")],
    },
    "experiment_assignments": {
        "cols": [("experiment_id", "TEXT", False), ("visitor_id", "TEXT", False), ("variant", "TEXT", False),
                 ("assigned_at", "TEXT", False)],
        "pk": ["experiment_id", "visitor_id"], "fk": [("experiment_id", "experiments", "experiment_id")],
    },
}

# 조인에 쓰는 외래 키 컬럼 색인 (기본 키의 첫 컬럼과 같은 것은 뺀다)
INDEXES = [("customers", "campaign_id"), ("support_tickets", "customer_id"), ("support_tickets", "agent_id"),
           ("csat_survey", "customer_id"), ("voc", "customer_id"), ("sessions", "campaign_id"),
           ("funnel_events", "session_id")]


def ddl(name, t):
    lines = []
    for col, typ, nullable in t["cols"]:
        if typ == "BOOL":
            lines.append(f"  {col} INTEGER{'' if nullable else ' NOT NULL'} CHECK ({col} IN (0, 1))")
        else:
            lines.append(f"  {col} {typ}{'' if nullable else ' NOT NULL'}")
    lines.append(f"  PRIMARY KEY ({', '.join(t['pk'])})")
    for u in t.get("unique", []):
        lines.append(f"  UNIQUE ({', '.join(u)})")
    for col, ref, refcol in t["fk"]:
        lines.append(f"  FOREIGN KEY ({col}) REFERENCES {ref} ({refcol})")
    return f"CREATE TABLE {name} (\n" + ",\n".join(lines) + "\n) STRICT"


def convert(value, typ, nullable, where):
    if value == "":
        if nullable:
            return None
        raise ValueError(f"{where}: NULL을 허용하지 않는 칸이 비어 있다")
    if typ == "INTEGER":
        return int(value)
    if typ == "REAL":
        return float(value)
    if typ == "BOOL":
        if value not in ("true", "false"):
            raise ValueError(f"{where}: true/false 가 아닌 값 «{value}»")
        return 1 if value == "true" else 0
    return value


def build(csv_dir, db_path):
    tmp = db_path + ".building"
    for p in (tmp, tmp + "-journal"):
        if os.path.exists(p):
            os.remove(p)
    con = sqlite3.connect(tmp)
    con.execute("PRAGMA foreign_keys = OFF")  # 다 넣은 뒤 foreign_key_check 로 한꺼번에 센다
    for name, t in TABLES.items():
        con.execute(ddl(name, t))
    for table, col in INDEXES:
        con.execute(f"CREATE INDEX ix_{table}_{col} ON {table} ({col})")

    csv_rows = {}
    for name, t in TABLES.items():
        path = os.path.join(csv_dir, f"{name}.csv")
        cols = [c[0] for c in t["cols"]]
        with open(path, encoding="utf-8", newline="") as f:
            reader = csv.reader(f)
            header = next(reader)
            if header != cols:
                raise ValueError(f"{name}.csv 헤더가 설계와 다르다\n  CSV : {header}\n  설계: {cols}")
            rows, n = [], 0
            for i, rec in enumerate(reader, start=2):
                if len(rec) != len(cols):
                    raise ValueError(f"{name}.csv {i}행: 칸 수가 {len(rec)}개 (설계 {len(cols)}개)")
                rows.append(tuple(convert(v, typ, nl, f"{name}.csv {i}행 {c}") for v, (c, typ, nl) in zip(rec, t["cols"])))
                n += 1
        con.executemany(f"INSERT INTO {name} ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})", rows)
        csv_rows[name] = n
    con.commit()

    fk_bad = {name: 0 for name in TABLES}
    for table, _rowid, _parent, _fkid in con.execute("PRAGMA foreign_key_check"):
        fk_bad[table] += 1
    report = []
    for name in TABLES:
        db_n = con.execute(f"SELECT COUNT(*) FROM {name}").fetchone()[0]
        report.append((name, csv_rows[name], db_n, fk_bad[name]))
    con.execute("PRAGMA optimize")
    con.close()

    ok = all(c == d and bad == 0 for _, c, d, bad in report)
    if ok:
        os.replace(tmp, db_path)
    else:
        os.replace(tmp, db_path + ".failed")
    return ok, report


def main():
    csv_dir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "csv")
    db_path = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, "telco.db")
    ok, report = build(csv_dir, db_path)
    print(f"{'테이블':24s} {'CSV 행':>9s} {'DB 행':>9s} {'외래 키 위반':>10s}")
    for name, c, d, bad in report:
        print(f"{name:24s} {c:>9,d} {d:>9,d} {bad:>10,d}")
    if ok:
        print(f"\n완료: {db_path}")
    else:
        print(f"\n검사 실패 — 기존 DB는 그대로 두고 {db_path}.failed 를 남겼다")
        sys.exit(1)


if __name__ == "__main__":
    main()
