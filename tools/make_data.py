# -*- coding: utf-8 -*-
"""
프랜차이즈 본부 FP&A 합성 데이터 생성기 (수업용, 실제 회사 자료 아님)

실행:  python tools/make_data.py
출력:  data/stores.csv, data/budgets.csv, data/journal_entries.csv, data/journal_lines.csv
       tools/answer/만든방법.md  (섞은 것의 정답지)
같은 SEED 이면 항상 같은 파일이 나온다.
"""
import calendar
import csv
import os
import random
from collections import Counter
from datetime import date, timedelta

SEED = 20251231
rng = random.Random(SEED)

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(BASE, "data")
ANSWER = os.path.join(BASE, "tools", "answer")

YEAR = 2025
MONTHS = list(range(1, 13))
SEASON = {1: 0.92, 2: 0.86, 3: 0.98, 4: 1.00, 5: 1.04, 6: 1.02,
          7: 1.10, 8: 1.12, 9: 1.00, 10: 1.00, 11: 0.97, 12: 1.10}

ACCOUNTS = {
    "1110": "현금", "1120": "카드매출채권", "1130": "가맹점 미수금",
    "1290": "감가상각누계액", "1410": "상품(식자재)",
    "2110": "미지급비용", "2120": "미지급금", "2150": "부가세예수금", "2310": "선수수익",
    "4110": "직영점 매출", "4210": "로열티 수익", "4220": "가맹비 수익",
    "4230": "광고분담금 수익", "4310": "물류 공급 매출",
    "5110": "직영점 매출원가", "5310": "물류 공급 원가",
    "6110": "인건비", "6120": "임차료", "6130": "수도광열비", "6140": "소모품비",
    "6150": "보험료", "6160": "통신비", "6210": "판매촉진비", "6220": "지급수수료",
    "6230": "가맹점 지원비", "6240": "교육훈련비", "6250": "가맹점 리뉴얼 지원비",
    "6310": "감가상각비",
}

# ---- 섞는 것 (정답지에만 기록) ------------------------------------------
N_NO_ACTUAL_DIRECT = 3      # 실적이 한 해 동안 없는 점포 (직영, 폐점 아님, 예산 있음)
N_NO_ACTUAL_FC = 5          # 실적이 한 해 동안 없는 점포 (가맹, 폐점 아님, 예산 있음)
NO_ACTUAL_ACCOUNTS = ["6150", "6250"]   # 예산만 있고 전표가 한 번도 없는 계정
N_RENEWAL_BUDGET_STORES = 40            # 6250 예산을 받은 가맹점 수
N_REVERSALS = 150                       # 역분개(취소) 전표 수
P_REVERSAL_NEXT_MONTH = 0.4             # 원 전표 다음 달에 역분개된 비율
P_REVERSAL_REISSUE = 0.65               # 역분개 후 수정 전표를 다시 끊은 비율
FRANCHISE_FEE_MONTHS = 12               # 가맹비를 나눠 인식하는 개월 수

REGIONS = {
    "서울": (30, ["강남", "서초", "송파", "강동", "마포", "용산", "성동", "광진", "종로", "중구",
                 "영등포", "구로", "관악", "동작", "노원", "도봉", "강서", "양천", "은평",
                 "서대문", "성북", "동대문", "중랑", "강북", "금천"]),
    "경기": (28, ["수원", "성남", "분당", "용인", "고양", "일산", "부천", "안양", "안산", "화성",
                 "평택", "의정부", "파주", "김포", "광명", "하남", "남양주", "시흥"]),
    "인천": (6, ["부평", "연수", "송도", "계양", "남동", "청라"]),
    "부산": (8, ["해운대", "서면", "동래", "남포", "사하", "수영", "부산대"]),
    "대구": (5, ["동성로", "수성", "달서", "칠곡"]),
    "대전": (4, ["둔산", "유성", "중앙로"]),
    "광주": (4, ["충장로", "상무", "첨단"]),
    "울산": (3, ["삼산", "울산남구"]),
    "강원": (3, ["춘천", "원주", "강릉"]),
    "충청": (4, ["청주", "천안", "세종"]),
    "전라": (2, ["전주", "여수"]),
    "경상": (3, ["창원", "김해", "포항"]),
}


def last_day(y, m):
    return date(y, m, calendar.monthrange(y, m)[1])


def rand_date(a, b):
    return a + timedelta(days=rng.randint(0, (b - a).days))


def r1000(x):
    return int(round(x / 1000.0)) * 1000


def period(y, m):
    return f"{y}-{m:02d}"


def open_factor(o, c, y, m):
    first, last = date(y, m, 1), last_day(y, m)
    if o > last or (c and c < first):
        return 0.0
    start = max(o, first)
    end = min(c, last) if c else last
    return ((end - start).days + 1) / ((last - first).days + 1)


# =========================================================================
# 1. stores
# =========================================================================
def make_stores():
    specs = []
    # (type, open_from, open_to, close_kind)
    for _ in range(95):
        specs.append(["직영", date(2014, 1, 1), date(2024, 6, 30)])
    for _ in range(205):
        specs.append(["가맹", date(2016, 1, 1), date(2024, 6, 30)])
    d_idx = [i for i, s in enumerate(specs) if s[0] == "직영"]
    f_idx = [i for i, s in enumerate(specs) if s[0] == "가맹"]
    rng.shuffle(d_idx)
    rng.shuffle(f_idx)
    for i in d_idx[:5]:
        specs[i][1:] = [date(2025, 2, 1), date(2025, 10, 31)]
    for i in f_idx[:18]:
        specs[i][1:] = [date(2025, 1, 5), date(2025, 11, 30)]
    for i in f_idx[18:30]:
        specs[i][1:] = [date(2024, 7, 1), date(2024, 12, 20)]

    stores = []
    for t, a, b in specs:
        region = rng.choices(list(REGIONS), weights=[v[0] for v in REGIONS.values()])[0]
        o = rand_date(a, b)
        stores.append({"type": t, "region": region, "open": o, "close": None})
    stores.sort(key=lambda s: s["open"])

    # 폐점: 2024년 폐점(정상), 2025년 중 폐점(정상)
    old = [s for s in stores if s["open"] < date(2023, 1, 1)]
    rng.shuffle(old)
    plan = [("직영", 1, 2024), ("가맹", 3, 2024), ("직영", 2, 2025), ("가맹", 8, 2025)]
    for t, n, yr in plan:
        cand = [s for s in old if s["type"] == t and s["close"] is None][:n]
        for s in cand:
            s["close"] = rand_date(date(yr, 1, 20), date(yr, 11, 30))

    # 실적 없는 점포 (섞는 것): 2024-07 이전 오픈, 폐점 아님
    for t, n in (("직영", N_NO_ACTUAL_DIRECT), ("가맹", N_NO_ACTUAL_FC)):
        cand = [s for s in stores if s["type"] == t and s["close"] is None
                and s["open"] < date(2024, 7, 1)]
        for s in rng.sample(cand, n):
            s["no_actual"] = True

    name_cnt = Counter()
    for i, s in enumerate(stores, 1):
        s["id"] = f"S{i:04d}"
        gu = rng.choice(REGIONS[s["region"]][1])
        name_cnt[gu] += 1
        k = name_cnt[gu]
        s["name"] = f"{gu}점" if k == 1 else f"{gu}{k}호점"
        s.setdefault("no_actual", False)
        if s["type"] == "직영":
            s["area"] = rng.randint(90, 240)
            s["rate"] = None
            s["base"] = rng.uniform(45e6, 110e6) * (1.12 if s["region"] == "서울" else 1.0)
        else:
            s["area"] = rng.randint(40, 150)
            if s["open"] < date(2020, 1, 1):
                s["rate"] = 0.03
            elif s["open"] < date(2024, 1, 1):
                s["rate"] = 0.035
            else:
                s["rate"] = 0.04
            s["base"] = rng.uniform(25e6, 75e6)
        s["drift"] = rng.gauss(0.96, 0.06)    # 실제 / 계획
        # 고정비
        s["rent"] = r1000(s["area"] * rng.uniform(38000, 55000) * (1.3 if s["region"] == "서울" else 1.0))
        s["depr"] = r1000(s["area"] * rng.uniform(14000, 22000))
        s["comm"] = r1000(rng.uniform(150000, 260000))
        s["insur"] = r1000(rng.uniform(300000, 600000))
        s["support"] = r1000(rng.uniform(200000, 500000))
    return stores


# =========================================================================
# 2. budgets  (2024-12 확정, 연중 수정 없음, 손익 계정만)
# =========================================================================
def make_budgets(stores, fee_contracts):
    rows = []
    renewal = set(s["id"] for s in rng.sample(
        [s for s in stores if s["type"] == "가맹" and (s["close"] is None or s["close"].year >= 2025)
         and s["open"] < date(2024, 1, 1)], N_RENEWAL_BUDGET_STORES))
    fee_by_store = {c["store_id"]: c for c in fee_contracts}

    for s in stores:
        if s["close"] and s["close"].year < YEAR:
            continue
        for m in MONTHS:
            f = open_factor(s["open"], None, YEAR, m)   # 폐점은 계획에 없었음
            if f == 0:
                continue
            S = s["base"] * SEASON[m] * f * 1.04
            acc = {}
            if s["type"] == "직영":
                acc = {"4110": S, "5110": S * 0.34, "6110": S * 0.21, "6120": s["rent"] * f,
                       "6130": S * 0.035, "6140": S * 0.015, "6150": s["insur"] * f,
                       "6160": s["comm"] * f, "6210": S * 0.02, "6220": S * 0.016,
                       "6310": s["depr"] * f}
            else:
                acc = {"4210": S * s["rate"], "4230": S * 0.01, "4310": S * 0.36,
                       "5310": S * 0.36 * 0.84, "6210": S * 0.006,
                       "6230": s["support"] * f, "6240": 150000 * f}
                if s["id"] in renewal:
                    acc["6250"] = rng.choice([1, 1.5, 2, 3]) * 1e6
                c = fee_by_store.get(s["id"])
                if c and period(YEAR, m) in c["schedule"]:
                    acc["4220"] = c["schedule"][period(YEAR, m)]
            for code in sorted(acc):
                rows.append({"budget_month": period(YEAR, m), "store_id": s["id"],
                             "account_code": code, "account_name": ACCOUNTS[code],
                             "budget_amount": r1000(acc[code])})
    return rows, renewal


# =========================================================================
# 3. journal entries / lines
# =========================================================================
class Entry:
    __slots__ = ("date", "period", "type", "source", "ref", "desc", "rev_of", "lines", "id", "tag", "store")

    def __init__(self, d, per, typ, src, ref, desc, lines, store, tag="normal"):
        self.date, self.period, self.type, self.source = d, per, typ, src
        self.ref, self.desc, self.lines, self.store, self.tag = ref, desc, lines, store, tag
        self.rev_of = None
        self.id = None


def L(code, dr=0, cr=0, store=None, memo=""):
    return {"code": code, "dr": int(dr), "cr": int(cr), "store": store, "memo": memo}


def balance(lines):
    """반올림 차이를 가장 큰 대변 라인에 흡수"""
    diff = sum(l["dr"] for l in lines) - sum(l["cr"] for l in lines)
    if diff:
        big = max((l for l in lines if l["cr"]), key=lambda l: l["cr"])
        big["cr"] += diff
    return lines


def maybe_late(d, y, m, p):
    if rng.random() < p:
        ny, nm = (y + 1, 1) if m == 12 else (y, m + 1)
        return date(ny, nm, rng.randint(1, 5))
    return d


def make_fee_contracts(stores):
    """가맹비: 오픈 월부터 12개월에 나눠 수익 인식"""
    contracts = []
    n = 0
    for s in stores:
        if s["type"] != "가맹" or s["open"] < date(2024, 7, 1):
            continue
        n += 1
        fee = rng.choice([10_000_000, 12_000_000, 15_000_000])
        per = fee // FRANCHISE_FEE_MONTHS
        sched = {}
        y, m = s["open"].year, s["open"].month
        for k in range(FRANCHISE_FEE_MONTHS):
            amt = per if k < FRANCHISE_FEE_MONTHS - 1 else fee - per * (FRANCHISE_FEE_MONTHS - 1)
            sched[period(y, m)] = amt
            m += 1
            if m > 12:
                y, m = y + 1, 1
        contracts.append({"store_id": s["id"], "no": f"FC-{s['open'].year}-{n:04d}",
                          "fee": fee, "open": s["open"], "schedule": sched})
    return contracts


def make_journal(stores, fee_contracts):
    E = []
    for s in stores:
        if s["no_actual"]:
            continue
        sid = s["id"]
        for m in MONTHS:
            f = open_factor(s["open"], s["close"], YEAR, m)
            if f == 0:
                continue
            ld = last_day(YEAR, m)
            per = period(YEAR, m)
            noise = rng.gauss(1.0, 0.07)
            if s["type"] == "직영":
                S = int(s["base"] * SEASON[m] * f * s["drift"] * noise)
                vat = int(round(S * 0.1))
                card = int((S + vat) * rng.uniform(0.85, 0.93))
                E.append(Entry(ld, per, "매출", "POS", f"POS-{sid}-{per}", f"{s['name']} {m}월 매출 마감",
                               [L("1120", dr=card, store=sid), L("1110", dr=S + vat - card, store=sid),
                                L("4110", cr=S, store=sid), L("2150", cr=vat, store=sid)], sid))
                cogs = int(S * rng.uniform(0.32, 0.37))
                E.append(Entry(maybe_late(ld, YEAR, m, 0.05), per, "원가", "SCM", f"SCM-{sid}-{per}",
                               f"{s['name']} {m}월 식자재 원가", [L("5110", dr=cogs, store=sid),
                                                              L("1410", cr=cogs, store=sid)], sid))
                pay = int(s["base"] * 0.2 * f * rng.gauss(1, 0.04) * (1.06 if m in (7, 8, 12) else 1))
                E.append(Entry(date(YEAR, m, 25), per, "비용", "급여", f"PAY-{per}", f"{m}월 급여 ({s['name']})",
                               [L("6110", dr=pay, store=sid), L("2110", cr=pay, store=sid)], sid))
                ex = [L("6120", dr=s["rent"] * f, store=sid),
                      L("6130", dr=S * rng.uniform(0.028, 0.045), store=sid),
                      L("6140", dr=S * rng.uniform(0.010, 0.020), store=sid),
                      L("6160", dr=s["comm"] * f * rng.uniform(0.95, 1.08), store=sid),
                      L("6220", dr=card / 1.1 * rng.uniform(0.016, 0.019), store=sid)]
                tot = sum(l["dr"] for l in ex)
                ex.append(L("2120", cr=tot, store=sid))
                E.append(Entry(maybe_late(ld, YEAR, m, 0.10), per, "비용", "AP", f"AP-{sid}-{per}",
                               f"{s['name']} {m}월 경비", ex, sid))
                dep = int(s["depr"] * f)
                E.append(Entry(ld, per, "결산", "고정자산", f"FA-{per}", f"{m}월 감가상각 ({s['name']})",
                               [L("6310", dr=dep, store=sid), L("1290", cr=dep, store=sid)], sid))
                if rng.random() < 0.38:
                    pr = int(S * rng.uniform(0.03, 0.07))
                    E.append(Entry(rand_date(date(YEAR, m, 1), ld), per, "비용", "AP", f"MK-{sid}-{per}",
                                   f"{s['name']} 판촉 행사비", [L("6210", dr=pr, store=sid),
                                                           L("2120", cr=pr, store=sid)], sid))
            else:
                F = s["base"] * SEASON[m] * f * s["drift"] * noise    # 가맹점 POS 매출(데이터에 없음)
                R, A = int(F * s["rate"]), int(F * 0.01)
                vat = int(round((R + A) * 0.1))
                E.append(Entry(ld, per, "매출", "가맹청구", f"BILL-{sid}-{per}",
                               f"{s['name']} {m}월 로열티·광고분담금 청구",
                               [L("1130", dr=R + A + vat, store=sid), L("4210", cr=R, store=sid),
                                L("4230", cr=A, store=sid), L("2150", cr=vat, store=sid)], sid))
                Lg = int(F * rng.uniform(0.33, 0.39))
                C = int(Lg * rng.uniform(0.82, 0.86))
                lv = int(round(Lg * 0.1))
                E.append(Entry(maybe_late(ld, YEAR, m, 0.04), per, "매출", "SCM", f"DLV-{sid}-{per}",
                               f"{s['name']} {m}월 물류 공급",
                               [L("1130", dr=Lg + lv, store=sid), L("4310", cr=Lg, store=sid),
                                L("2150", cr=lv, store=sid), L("5310", dr=C, store=sid),
                                L("1410", cr=C, store=sid)], sid))
                if rng.random() < 0.42:
                    ls = [L("6230", dr=s["support"] * rng.uniform(0.8, 1.6), store=sid)]
                    if rng.random() < 0.35:
                        ls.append(L("6240", dr=r1000(rng.uniform(100000, 350000)), store=sid))
                    if rng.random() < 0.30:
                        ls.append(L("6210", dr=F * rng.uniform(0.008, 0.02), store=sid))
                    ls.append(L("2120", cr=sum(l["dr"] for l in ls), store=sid))
                    E.append(Entry(rand_date(date(YEAR, m, 1), ld), per, "비용", "AP", f"SUP-{sid}-{per}",
                                   f"{s['name']} 가맹점 지원", ls, sid))

    # ---- 가맹비 (계약 시 선수수익, 이후 매월 수익 인식) -------------------
    split_entries = []
    for c in fee_contracts:
        sid = c["store_id"]
        if c["open"].year == YEAR:
            vat = c["fee"] // 10
            E.append(Entry(c["open"], period(YEAR, c["open"].month), "선수금", "가맹청구", c["no"],
                           "가맹계약 가맹비 청구",
                           [L("1130", dr=c["fee"] + vat, store=sid), L("2310", cr=c["fee"], store=sid),
                            L("2150", cr=vat, store=sid)], sid, tag="fee_contract"))
        for k, (per, amt) in enumerate(c["schedule"].items(), 1):
            if not per.startswith(str(YEAR)):
                continue
            y, m = map(int, per.split("-"))
            e = Entry(last_day(y, m), per, "수익인식", "가맹청구", c["no"],
                      f"가맹비 수익 인식 ({k}/{FRANCHISE_FEE_MONTHS})",
                      [L("2310", dr=amt, store=sid), L("4220", cr=amt, store=sid)], sid, tag="fee_split")
            E.append(e)
            split_entries.append(e)

    for e in E:
        for l in e.lines:
            l["dr"], l["cr"] = int(round(l["dr"])), int(round(l["cr"]))
        balance(e.lines)

    # ---- 역분개 --------------------------------------------------------------
    pool = [e for e in E if e.tag == "normal" and e.type in ("매출", "원가", "비용")]
    originals = rng.sample(pool, N_REVERSALS)
    rev_stats = Counter()
    for o in originals:
        y, m = map(int, o.period.split("-"))
        if m < 12 and rng.random() < P_REVERSAL_NEXT_MONTH:
            ny, nm = y, m + 1
            rd = date(ny, nm, rng.randint(3, 20))
            rper = period(ny, nm)
            rev_stats["next_month"] += 1
        else:
            rd = min(o.date + timedelta(days=rng.randint(0, 6)), max(o.date, last_day(y, m)))
            rper = o.period
            rev_stats["same_month"] += 1
        rl = [L(l["code"], dr=l["cr"], cr=l["dr"], store=l["store"]) for l in o.lines]
        r = Entry(rd, rper, "역분개", "수기", o.ref, f"[역분개] {o.desc}", rl, o.store, tag="reversal")
        r.rev_of = o
        o.tag = "reversed"
        E.append(r)
        if rng.random() < P_REVERSAL_REISSUE:
            k = rng.uniform(0.88, 1.12)
            nl = [L(l["code"], dr=l["dr"] * k, cr=l["cr"] * k, store=l["store"]) for l in o.lines]
            for l in nl:
                l["dr"], l["cr"] = int(round(l["dr"])), int(round(l["cr"]))
            balance(nl)
            E.append(Entry(rd, rper, o.type, "수기", o.ref, f"{o.desc} (수정)", nl, o.store, tag="reissue"))
            rev_stats["reissued"] += 1

    # ---- 번호 매기기 ---------------------------------------------------------
    order = list(range(len(E)))
    rng.shuffle(order)
    keyed = sorted(zip(order, E), key=lambda t: (t[1].date, 0 if t[1].tag != "reversal" and t[1].tag != "reissue" else 1, t[0]))
    E = [e for _, e in keyed]
    for i, e in enumerate(E, 1):
        e.id = f"JE{YEAR}{i:06d}"
    return E, originals, rev_stats, split_entries


# =========================================================================
# 4. write
# =========================================================================
def write_csv(name, header, rows):
    path = os.path.join(DATA, name)
    with open(path, "w", encoding="utf-8-sig", newline="") as fp:
        w = csv.writer(fp)
        w.writerow(header)
        for r in rows:
            w.writerow(["" if v is None else v for v in r])
    return len(rows)


def main():
    os.makedirs(DATA, exist_ok=True)
    os.makedirs(ANSWER, exist_ok=True)

    stores = make_stores()
    fee_contracts = make_fee_contracts(stores)
    budgets, renewal = make_budgets(stores, fee_contracts)
    E, originals, rev_stats, split_entries = make_journal(stores, fee_contracts)

    counts = {}
    counts["stores"] = write_csv(
        "stores.csv",
        ["store_id", "store_name", "store_type", "region", "open_date", "close_date", "area_m2", "royalty_rate"],
        [[s["id"], s["name"], s["type"], s["region"], s["open"].isoformat(),
          s["close"].isoformat() if s["close"] else None, s["area"], s["rate"]] for s in stores])
    counts["budgets"] = write_csv(
        "budgets.csv",
        ["budget_month", "store_id", "account_code", "account_name", "budget_amount"],
        [[b["budget_month"], b["store_id"], b["account_code"], b["account_name"], b["budget_amount"]]
         for b in budgets])
    counts["journal_entries"] = write_csv(
        "journal_entries.csv",
        ["je_id", "je_date", "fiscal_period", "je_type", "source", "ref_doc_no", "description", "reversal_of_je_id"],
        [[e.id, e.date.isoformat(), e.period, e.type, e.source, e.ref, e.desc,
          e.rev_of.id if e.rev_of else None] for e in E])
    line_rows = []
    for e in E:
        for n, l in enumerate(e.lines, 1):
            line_rows.append([e.id, n, l["code"], ACCOUNTS[l["code"]], l["store"],
                              l["dr"] if l["dr"] else None, l["cr"] if l["cr"] else None])
    counts["journal_lines"] = write_csv(
        "journal_lines.csv",
        ["je_id", "line_no", "account_code", "account_name", "store_id", "debit_amount", "credit_amount"],
        line_rows)

    # ---- 검증 ---------------------------------------------------------------
    for e in E:
        assert sum(l["dr"] for l in e.lines) == sum(l["cr"] for l in e.lines), e.id
        assert all((l["dr"] > 0) != (l["cr"] > 0) for l in e.lines), e.id
    used_codes = {l["code"] for e in E for l in e.lines}
    for c in NO_ACTUAL_ACCOUNTS:
        assert c not in used_codes

    write_answer(stores, budgets, renewal, E, originals, rev_stats, split_entries, fee_contracts, counts)

    for k, v in counts.items():
        print(f"{k}: {v:,} rows")


def write_answer(stores, budgets, renewal, E, originals, rev_stats, split_entries, fee_contracts, counts):
    no_act = [s for s in stores if s["no_actual"]]
    closed24 = [s for s in stores if s["close"] and s["close"].year == 2024]
    closed25 = [s for s in stores if s["close"] and s["close"].year == 2025]
    b_cnt = Counter(b["account_code"] for b in budgets)
    b_amt = Counter()
    for b in budgets:
        b_amt[b["account_code"]] += b["budget_amount"]
    late = [e for e in E if e.date > last_day(*map(int, e.period.split("-")))]
    cross = [e for e in E if e.tag == "reversal" and e.period != e.rev_of.period]
    reissue = [e for e in E if e.tag == "reissue"]
    c24 = [c for c in fee_contracts if c["open"].year == 2024]
    c25 = [c for c in fee_contracts if c["open"].year == 2025]
    split_amt = sum(e.lines[1]["cr"] for e in split_entries)
    rev_amt_4 = sum(l["cr"] - l["dr"] for o in originals for l in o.lines if l["code"].startswith("4"))

    def ids(lst):
        return ", ".join(s["id"] for s in lst)

    md = f"""# 만든 방법 — 정답지 (학생에게 보여주지 않는다)

`python tools/make_data.py` 로 다시 만든다. SEED = {SEED}. 같은 SEED면 같은 파일이 나온다.
실제 회사 자료는 쓰지 않았다. 점포 이름은 지역 이름 + 호점 번호로 만든 가짜 이름이다.

## 결과 행 수

| 파일 | 행 수 |
|---|---:|
| data/stores.csv | {counts['stores']:,} |
| data/budgets.csv | {counts['budgets']:,} |
| data/journal_entries.csv | {counts['journal_entries']:,} |
| data/journal_lines.csv | {counts['journal_lines']:,} |

## 일부러 섞은 것 4가지

### 1. 한 해 동안 실적이 없는 점포 — {len(no_act)}곳
- 직영 {N_NO_ACTUAL_DIRECT}곳 + 가맹 {N_NO_ACTUAL_FC}곳: {ids(no_act)}
- 2024-07 이전 오픈, `close_date` 비어 있음(영업 중으로 보임), 2025 예산은 12개월 모두 있음, `journal_lines`에는 한 줄도 없음.
- 함정: 점포 마스터를 기준으로 LEFT JOIN 하지 않으면 보고서에서 조용히 사라진다. 예산 대비 달성률 0%로 나와야 정상.
- 헷갈리게 하는 정상 케이스(섞은 것 아님): 2024년에 폐점한 {len(closed24)}곳({ids(closed24)})도 실적이 없다. 이들은 `close_date`가 2024라 예산도 없다.
  2025년 중 폐점한 {len(closed25)}곳({ids(closed25)})은 폐점 월 이후 실적이 없지만 예산은 12개월 그대로 남아 있다(회사 규칙).

### 2. 예산은 있는데 실적이 한 번도 없는 계정 — 2개
| 계정 | 예산 행 수 | 예산 합계(원) | 대상 |
|---|---:|---:|---|
| 6150 보험료 | {b_cnt['6150']:,} | {b_amt['6150']:,} | 2025 예산이 있는 직영점 전부(시나리오: 본부가 일괄 처리해서 점포 전표가 없음) |
| 6250 가맹점 리뉴얼 지원비 | {b_cnt['6250']:,} | {b_amt['6250']:,} | 가맹점 {len(renewal)}곳, 12개월 |
- 함정: 실적(journal_lines) 기준으로 계정 목록을 만들면 이 두 계정이 빠지고, 예산 대비 차이에서 예산만큼의 유리한 차이가 보이지 않는다. 예산 기준 FULL/LEFT JOIN 이 필요하다.

### 3. 역분개(취소)된 전표 — 원 전표 {len(originals)}건, 역분개 전표 {len(originals)}건
- 역분개 전표: `je_type`=역분개, `reversal_of_je_id`=원 전표 번호, 라인은 원 전표와 차·대변이 뒤집혀 있다. `ref_doc_no`는 원 전표와 같다.
- 원 전표는 그대로 남아 있다(지워지지 않음). 원 전표에는 표시가 없다.
- 같은 달 역분개 {rev_stats['same_month']}건 / **다음 달 역분개 {rev_stats['next_month']}건** (fiscal_period 가 다름 → 월별 실적이 원 전표 달은 부풀고, 역분개 달은 줄어든다)
- 역분개 후 수정 전표를 다시 끊은 것: {len(reissue)}건 (`description` 끝이 «(수정)», `source`=수기, 금액은 원 전표의 ±12% 이내). 나머지 {len(originals) - len(reissue)}건은 취소만 됨.
- 역분개된 원 전표의 수익 계정(4xxx) 금액 합: {rev_amt_4:,}원
- 함정: 역분개 전표만 빼고 원 전표를 남기면 이중 계상, 둘 다 빼거나 둘 다 넣어야 맞다. 월별로 보면 다음 달 역분개 {len(cross)}건 때문에 둘 다 넣어도 달별 금액이 원래 의도와 다르다.

### 4. 여러 달에 나눠 인식한 매출 — 가맹비 {len(fee_contracts)}건 계약, 수익 인식 전표 {len(split_entries)}건
- 가맹비는 계약(오픈) 때 `2310 선수수익`으로 받고, 오픈 월부터 {FRANCHISE_FEE_MONTHS}개월 동안 `4220 가맹비 수익`으로 나눠 인식한다. 마지막 달에 나머지 원 단위를 몰아준다.
- 2024년 하반기 계약 {len(c24)}건: 계약 전표는 2024년이라 이 데이터에 없고, 2025년에 남은 달의 인식 전표만 있다.
- 2025년 계약 {len(c25)}건: 계약 전표(`je_type`=선수금) 1건 + 2025년 안의 인식 전표. 2026년으로 넘어가는 몫은 데이터에 없다.
- 같은 계약은 `ref_doc_no`(FC-연도-번호)가 같고, `description`에 «(k/12)» 가 붙는다.
- 2025년에 인식된 4220 합계: {split_amt:,}원
- 함정: (1) 가맹비 수익 행 수를 «신규 계약 수»로 세면 크게 부풀려진다. (2) 계약 전표의 청구 금액(1130 차변)을 매출로 잡으면 아직 인식하지 않은 몫까지 매출이 된다. (3) 2025 오픈 점포만 가맹비 매출이 있다고 생각하면 2024 하반기 오픈 점포의 매출을 놓친다.

## 섞은 것은 아니지만 현업 규칙으로 데이터 사전에 적은 것
- 마감 후 전표: `je_date`가 다음 달 1~5일인데 `fiscal_period`는 전월인 전표 {len(late)}건. 보고는 `fiscal_period` 기준.
- 2025년 중 폐점·신규 오픈 점포, 예산은 2024-12 확정 후 수정 없음.
- 1·2로 시작하는 재무상태표 계정(현금, 미수금, 부가세예수금, 선수수익 등)은 손익 집계에서 뺀다.
"""
    with open(os.path.join(ANSWER, "만든방법.md"), "w", encoding="utf-8") as fp:
        fp.write(md)


if __name__ == "__main__":
    main()
