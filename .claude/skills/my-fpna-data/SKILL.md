---
name: my-fpna-data
description: "커피 · 음료 프랜차이즈 본부 FP&A 데이터(이 폴더 data/ 의 parquet 6개 — stores · budgets · journal_entries · journal_lines · products · menu_sales, edata9-data MCP로 DuckDB 조회) 분석 스킬. 점포 · 전표 · 계정 · 예산 · 메뉴별 판매와 원가를 조회할 때 엔티티 정의, 표준 조건, 지표 계산, 신입이 하는 실수를 알려 준다. 직영점 한 곳당 매출 · 비용 · 손익 · 공헌이익, 본부 매출, 예산 대비 실적 · 달성률, 계정별 차이, 직영점/가맹점별 매출처럼 이 데이터를 세거나 조인하는 질문이면, 표 이름을 말하지 않아도 이 스킬을 쓴다."
---

# 프랜차이즈 본부 FP&A 데이터 분석

> data-context-extractor 로 만든 **초안**이다. 인터뷰 다섯 질문의 답은 담당자가 준 것이고, 데이터 사실(행 수 · 키 · 범위)은 조회로 확인했다(2026-11-28 기준). 데이터는 수업용 합성 데이터다. 회사 규칙의 원문은 `docs/데이터_사전.md`.

## SQL 방언: DuckDB

- 조회는 `mcp__edata9-data__query` 로 한다. 읽기 전용 한 문장만 돈다. 결과는 «전체 행 수 + 앞 20행».
- 표 이름은 스키마 없이 그대로: `FROM journal_lines`.
- 날짜 상수 `DATE '2025-12-31'`, 월 문자열 `strftime(je_date, '%Y-%m')`.
- 조건부 집계 `SUM(x) FILTER (WHERE ...)`, `COUNT(DISTINCT store_id)`.
- **계정 코드는 문자**다: `account_code = '4110'`, 계정군은 `account_code LIKE '6%'`.
- 금액은 `debit_amount` · `credit_amount` 중 하나만 있고 나머지는 NULL → 항상 `COALESCE(x, 0)`.

---

## 엔티티 구분

**«점포»는 `stores` 한 행이다** (300곳, 폐점 점포 포함). 질문이 어느 범위인지 먼저 정한다.
- **직영점 / 가맹점**: `stores.store_type = '직영'` / `'가맹'` (직영 95 · 가맹 205)
- **영업 중 점포**: 기준일에 `open_date <= 기준일` 이고 `close_date IS NULL OR close_date > 기준일`
- **그 달 실적이 있는 점포**: 그 달(`fiscal_period`) 손익 계정 라인이 하나라도 나온 점포. `metrics/` 의 직영점 한 곳당 지표의 분모가 이것이다. 영업 중 점포 수와 **다르다**

| 2025-12 기준 | 직영 | 가맹 |
|---|---:|---:|
| `stores` 전체 | 95 | 205 |
| 말일에 영업 중 | 92 | 194 |
| 12월 손익 실적이 있는 직영점 (정의서 분모) | 89 | — |

영업 중인데 한 해 동안 실적이 없는 점포가 있어서 «영업 중»과 «실적 있음»이 갈린다. 질문이 «점포 수»면 어느 범위인지 먼저 확인한다.

**식별자**

| 대상 | 키 |
|---|---|
| 점포 | `store_id` |
| 전표 | `je_id` |
| 전표 라인 | `je_id + line_no` |
| 계정 | `account_code` (계정 마스터 표는 없다. 이름은 각 행의 `account_name`) |
| 예산 한 행 | `budget_month + store_id + account_code` |

**관계** (값이 실제로 이어지는지 조회로 확인함)
- 전표 → 라인: 1:N (`je_id`, 전표당 2~6줄)
- 점포 → 라인: 1:N (`journal_lines.store_id`)
- 점포 → 예산: 1:N (`budgets.store_id`)
- 원 전표 → 역분개 전표: 1:0..1 (`journal_entries.reversal_of_je_id`)
- 예산 ↔ 실적: 외래 키가 아니라 `store_id + account_code + 월(budget_month = fiscal_period)` 조합으로 맞춘다

자세한 것은 `references/entities.md`.

---

## 용어

| 용어 | 뜻 | 주의 |
|---|---|---|
| 실적 | 손익 계정 라인 금액을 `fiscal_period` 로 묶은 합. 수익(4xxx) = 대변 − 차변, 비용(5·6xxx) = 차변 − 대변 | |
| 손익 계정 | 4xxx 수익 · 5xxx 매출원가 · 6xxx 판매관리비 | 1 · 2xxx 는 재무상태표 계정 |
| 본부 매출 | 4110 직영점 매출 + 4210 로열티 + 4220 가맹비 + 4230 광고분담금 + 4310 물류 공급 매출 | 가맹점 POS 매출은 본부 매출이 아니라 데이터에 없다 |
| 회계기간 | `journal_entries.fiscal_period` (YYYY-MM) | 보고 월의 유일한 기준 |
| 역분개 | `je_type = '역분개'`, `reversal_of_je_id` 가 원 전표를 가리킨다 | 원 전표는 지워지지 않고 남아 있다 |
| 변동비 (직영점 공헌이익) | 5110 · 6130 수도광열비 · 6140 소모품비 · 6220 지급수수료 | 나머지 6xxx(인건비 · 임차료 · 통신비 · 보험료 · 판매촉진비 · 감가상각비)는 고정비 |
| 예산 | 2024-12 확정, 연중 수정 없음. 손익 계정만 | 2025 폐점 점포도 12개월 예산이 남아 있다 |
| 마감 후 전표 | `je_date` 가 다음 달 1~5일인데 `fiscal_period` 는 전월인 전표 | 월 마감이 다음 달 5영업일 안에 끝나서 생긴다 |
| 수정 전표 | 역분개 뒤 다시 끊은 전표. `source = '수기'`, 적요 끝이 «(수정)», `ref_doc_no` 는 원 전표와 같다 | 역분개 쌍을 빼도 수정 전표는 남는다(실적) |
| 로열티 · 광고분담금 | 가맹점 POS 매출 × `royalty_rate` / × 1%. 매월 말일 청구 전표 한 장(4210 · 4230) | |
| 가맹비 | 계약 때 `2310 선수수익` 으로 받고(`je_type = '선수금'`), 이후 여러 달에 나눠 `4220` 으로 인식(`je_type = '수익인식'`) | 계약 단위는 `ref_doc_no` (FC-연도-번호) |
| 부가세 | 매출 계정에는 없다. `2150 부가세예수금` 에 따로 | 금액은 모두 부가세 별도 |

---

## 표준 조건

이 데이터에는 테스트 · 내부 플래그가 없다. 대신 **손익 · 예산 대비 실적을 세는 모든 쿼리**에 아래를 붙인다.

```sql
-- 1) 재무상태표 계정(1·2xxx)은 뺀다
WHERE l.account_code >= '4'          -- 또는 account_code LIKE '4%' / '5%' / '6%'
-- 2) 월은 항상 회계기간으로 묶는다
  AND e.fiscal_period = '2025-12'    -- je_date 로 묶지 않는다
```

`metrics/` 정의서를 따를 때는 역분개 쌍도 뺀다.

```sql
  AND e.reversal_of_je_id IS NULL
  AND e.je_id NOT IN (SELECT reversal_of_je_id FROM journal_entries WHERE reversal_of_je_id IS NOT NULL)
```

**예외**
- 재무상태표(미수금 · 선수수익 · 부가세예수금)를 볼 때만 1 · 2xxx 를 쓴다.
- 전표 처리 지연(마감 후 전표)을 볼 때만 `je_date` 를 쓴다.

---

## 지표

지표는 이 폴더 `metrics/` 의 정의서가 기준이다. **세기 전에 정의서를 읽고 그 `sql` 대로 센다.** 답 첫 줄에 따른 정의서 id를 적는다. 정의서가 없는 지표는 세지 말고 정해야 할 가정을 먼저 묻는다.

| 지표 | 정의서 id | 한 줄 요약 |
|---|---|---|
| 직영점 한 곳당 월 매출 | `direct_sales_per_store` | 4110 실적 ÷ 그 달 실적이 있는 직영점 수 |
| 직영점 한 곳당 월 비용 | `direct_cost_per_store` | (5110 + 6xxx) 실적 ÷ 같은 분모 |
| 직영점 한 곳당 월 손익 | `direct_profit_per_store` | 파생: 매출 − 비용 |
| 직영점 한 곳당 월 공헌이익 | `direct_contribution_per_store` | (4110 − 변동비) ÷ 같은 분모 |
| 본부 매출 | **정의서 없음** | 역분개 처리 · 가맹비 기준을 먼저 묻는다 |
| 예산 달성률 | **정의서 없음** | 분모 범위(폐점 후 예산 · 실적 없는 점포/계정) · 당월/누계 · 역분개 처리를 먼저 묻는다 |

공통: 기간 = 월(`fiscal_period`), 거르기 = `store_type = '직영'`, 제외 = 역분개 전표와 그 원 전표 둘 다, 최소 표본 = 분모 30곳.
계산식 · 버린 정의 · 정해야 할 선택지는 `references/metrics.md`.

### 검증용 기준값 (2025-12, `tools/check_metrics.py` · 화면 · 원본 재계산이 모두 같음)

| 정의서 id | 분자 | 분모 | 값 |
|---|---:|---:|---:|
| `direct_sales_per_store` | 7,753,363,437 | 89 | 87,116,443원 |
| `direct_cost_per_store` | 5,960,141,096 | 89 | 66,967,877원 |
| `direct_profit_per_store` | (a − b) | — | 20,148,566원 |
| `direct_contribution_per_store` | 4,556,945,712 | 89 | 51,201,637원 |

새로 짠 쿼리가 이 값과 다르면 조건(역분개 · 월 기준 · 계정 범위 · DISTINCT)부터 의심한다.

### 정의서를 새로 만들 때
- 형식은 이 폴더 `README.md` 의 «정의서 한 장의 모양». `elements` 다섯 문장 + `min_sample` 이 비면 카드에 «정의 미완성»이 뜬다.
- **분모가 있는 금액 지표(한 곳당 ○○)에는 `"scale": 1`, `"unit": "원"` 을 넣는다.** 넣지 않으면 앱이 비율로 보고 ×100 해서 %로 표시한다.
- 파생 지표(`kind: derived`)는 `inputs` 의 id 가 `metrics/` 에 있어야 한다. 최소 표본은 입력 정의서가 값을 비우는 것으로 걸린다.
- 만든 뒤: `metrics/index.json` 에 파일 이름 추가 → 대시보드에 보이려면 `dashboard.json` 의 `kpis` · `trends` 에 id 추가 → `python -X utf8 tools/check_metrics.py` 로 «정의서 완성»과 값 확인 → `/정의점검` 으로 문장과 SQL 대조.
- 사람이 정할 것(분모 · 기간 · 제외 · 버린 정의)은 대신 정하지 않는다. 요청에 없는 세부를 채웠으면 답에 따로 적는다.

---

## 데이터 범위

| 표 | 한 행 | 행 수 | 범위 |
|---|---|---:|---|
| `stores` | 점포 1곳 | 300 | 오픈 2014-02 ~ 2025-11, 폐점 2024-03 ~ 2025-11 |
| `budgets` | 점포 × 계정 × 월 예산 | 29,167 | 2025-01 ~ 2025-12 |
| `journal_entries` | 전표 1건 | 11,584 | `fiscal_period` 2025-01 ~ 12, `je_date` ~ 2026-01-05 |
| `journal_lines` | 전표의 계정 라인 1개 | 41,686 | |
| `products` | 메뉴 1개 (가상 커피 · 음료 브랜드) | 22 | 계절 메뉴 · 출시 · 판매 종료 있음 |
| `menu_sales` | 직영점 × 메뉴 × 월 판매 | 20,737 | 2025-01 ~ 2025-12, 직영점 91곳 |

**메뉴 데이터 주의**
- 키는 `sales_month + store_id + product_id`. 가맹점 메뉴 판매는 없다.
- 점포 · 월 합계는 장부와 맞춰 두었다: `SUM(net_sales)` = 4110, `SUM(cost_amount)` = 5110 (정의서 기준, 역분개 쌍 제외). 회계에서 취소만 되고 다시 발행되지 않은 달(점포 · 월 16개)은 POS 금액이 남아 다르다. 장부 숫자가 필요하면 장부(`journal_lines`)에서 센다.
- `cost_amount` 는 레시피 원가 비중으로 5110 을 나눈 값이라 잔당 원가가 `recipe_cost` 보다 조금 높다. 판매관리비는 메뉴에 나누지 않는다 → 메뉴별 «손익» · «공헌이익»은 이 데이터로 답할 수 없다(메뉴별 매출총이익까지만).
- `list_price` 는 부가세 포함, `net_sales` 는 부가세 별도.
- 화면: 앱의 «메뉴» 탭. 무엇을 셀지는 `menu.json` 의 SQL에 있다.

월 단위 추출 데이터라 실시간 갱신이 없다. 마지막 달은 `SELECT MAX(fiscal_period) FROM journal_entries`.

---

## 참고 파일

| 주제 | 파일 | 쓰는 때 |
|---|---|---|
| 엔티티 | `references/entities.md` | 점포 범위 · 키 · 관계 |
| 지표 | `references/metrics.md` | 정의서 요약, 정의서 없는 지표의 선택지 |
| 표 | `references/tables.md` | 컬럼 · 값 목록 · 계정 코드 · 예시 쿼리 |
| 회사 규칙 원문 | `docs/데이터_사전.md` | 마감 · 부가세 · 로열티 · 변동비 규칙 |
| 정의서 | `metrics/*.json`, `metrics/index.json` | 지표를 셀 때 따르는 SQL |
| 대시보드 배치 | `dashboard.json` | 대시보드 탭에 올린 지표 id (지금은 직영점 한 곳당 4개) |
| ERD | `erd.html` | 값으로 확인한 관계 그림 |

---

## 자주 쓰는 쿼리

### 직영점 점포별 월 손익 (정의서 기준 조건)
```sql
SELECT l.store_id,
       SUM(COALESCE(l.credit_amount, 0) - COALESCE(l.debit_amount, 0)) AS profit
FROM journal_lines l
JOIN journal_entries e ON e.je_id = l.je_id
JOIN stores s ON s.store_id = l.store_id
WHERE e.fiscal_period = '2025-12'
  AND s.store_type = '직영'
  AND (l.account_code IN ('4110', '5110') OR l.account_code LIKE '6%')
  AND e.reversal_of_je_id IS NULL
  AND e.je_id NOT IN (SELECT reversal_of_je_id FROM journal_entries WHERE reversal_of_je_id IS NOT NULL)
GROUP BY l.store_id
```

### 예산 대비 실적 (예산을 기준으로 실적을 붙인다)
```sql
WITH act AS (
  SELECT l.store_id, l.account_code, e.fiscal_period AS m,
         SUM(CASE WHEN l.account_code LIKE '4%'
                  THEN COALESCE(l.credit_amount, 0) - COALESCE(l.debit_amount, 0)
                  ELSE COALESCE(l.debit_amount, 0) - COALESCE(l.credit_amount, 0) END) AS actual
  FROM journal_lines l JOIN journal_entries e ON e.je_id = l.je_id
  WHERE l.account_code >= '4'
  GROUP BY ALL
)
SELECT COALESCE(b.account_code, a.account_code) AS account_code,
       SUM(b.budget_amount) AS budget, SUM(COALESCE(a.actual, 0)) AS actual
FROM budgets b
FULL JOIN act a ON a.store_id = b.store_id AND a.account_code = b.account_code AND a.m = b.budget_month
WHERE COALESCE(b.budget_month, a.m) = '2025-12'
GROUP BY 1 ORDER BY 1
```
역분개 처리는 질문에 맞게 정한다(정해진 정의서가 없다).

### 기준일에 영업 중인 점포
```sql
SELECT store_type, COUNT(*) AS stores
FROM stores
WHERE open_date <= DATE '2025-12-31'
  AND (close_date IS NULL OR close_date > DATE '2025-12-31')
GROUP BY store_type
```

---

## 신입이 하는 실수

- **`journal_lines` 행 수로 점포 수를 센다** — 점포 한 곳에 한 달 라인이 여러 줄이다(매출 · 원가 · 급여 · 경비 · 감가상각 …) → `COUNT(DISTINCT store_id)`.
- **전기일(`je_date`)로 월을 묶는다** — 마감 기간 전표는 다음 달 날짜로 기록된다 → `fiscal_period` 로 묶는다.
- **역분개 전표만 빼고 원 전표는 남긴다** — 취소된 금액이 그대로 더해진다 → 둘 다 빼거나(정의서 기준) 둘 다 넣는다. 원 전표와 역분개 전표의 `fiscal_period` 가 다른 경우도 있다.
- **실적에 예산을 붙인다** — 실적이 없는 점포 · 계정의 예산이 빠진다 → 예산(또는 FULL JOIN)을 기준으로 실적을 붙인다.
- **공헌이익에서 인건비 · 판매촉진비를 변동비로 뺀다** — 회사 규칙은 둘 다 고정비로 본다 → 변동비는 5110 · 6130 · 6140 · 6220 만.

그 밖에 조회로 확인한 것
- `ref_doc_no` 는 유일하지 않다(급여 · 감가상각은 그달 직영점 전체가 한 번호, 역분개 · 수정 전표는 원 전표와 같은 번호, 가맹비는 같은 계약 번호가 여러 달). 전표를 셀 때는 `je_id`.
- 가맹비(4220)는 계약 한 건이 여러 달에 나눠 인식된다. 4220 전표 수를 신규 계약 수로 세지 않는다.
- 계정 목록을 실적(`journal_lines`)에서 만들면 예산만 있고 전표가 없는 계정이 빠진다. 계정 목록은 예산 · 사전 기준.
- 금액 컬럼의 NULL 을 그대로 빼면(`credit_amount - debit_amount`) 결과가 NULL 이 된다 → `COALESCE`.

---

## 문제 해결

- **MCP 결과가 20행에서 잘린다**: 상세 행을 보지 말고 집계(`GROUP BY`)해서 본다. 전체 행 수는 결과 첫 줄에 나온다.
- **«읽기 전용» 오류**: SELECT · WITH 한 문장만 돈다. 세미콜론으로 두 문장을 이으면 거부된다. 정의서 SQL에도 `create` · `set` · `copy` 같은 단어가 문자열 밖에 있으면 카드가 «계산 오류»가 된다.
- **계정 코드 비교가 안 맞는다**: `account_code = 4110`(숫자) 이 아니라 `'4110'`(문자).
- **화면 확인**: 이 폴더에서 `python -m http.server <포트>` 후 브라우저로 연다. 8000 번은 다른 폴더 앱이 쓰고 있을 수 있으니 비어 있는 포트를 쓴다. `app.js` 를 고친 뒤에는 캐시 때문에 새로고침(Ctrl+F5)해야 반영된다.
- **같은 폴더의 `edata9-data-analyst` 스킬**은 통신사 데이터용이다. 이 데이터 질문에는 쓰지 않는다.
