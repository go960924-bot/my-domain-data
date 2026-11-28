# 표

모두 `data/*.parquet`, MCP에서 표 이름 그대로 조회한다. 월 1회 추출 데이터(2025-01 ~ 2025-12).

## stores — 점포 1곳 (300행, 키 `store_id`)

| 컬럼 | 타입 | 뜻 / 주의 |
|---|---|---|
| store_id | VARCHAR | 점포 번호 |
| store_name | VARCHAR | 점포 이름 |
| store_type | VARCHAR | 직영 · 가맹 |
| region | VARCHAR | 12개 지역 (서울 · 경기 · 인천 · 부산 · 대구 · 대전 · 광주 · 울산 · 강원 · 충청 · 전라 · 경상) |
| open_date | DATE | 오픈일 |
| close_date | DATE | 폐점일, 영업 중이면 NULL |
| area_m2 | INTEGER | 면적 |
| royalty_rate | DOUBLE | 가맹점만. 직영점은 NULL |

## budgets — 점포 × 계정 × 월 예산 (29,167행)

| 컬럼 | 타입 | 뜻 / 주의 |
|---|---|---|
| budget_month | VARCHAR | YYYY-MM (`fiscal_period` 와 맞춘다) |
| store_id | VARCHAR | 점포 |
| account_code | VARCHAR | 손익 계정만 |
| account_name | VARCHAR | 계정 이름 |
| budget_amount | BIGINT | 원, 천 원 단위, 수익 · 비용 모두 양수 |

## journal_entries — 전표 1건 (11,584행, 키 `je_id`)

| 컬럼 | 타입 | 뜻 / 주의 |
|---|---|---|
| je_id | VARCHAR | 전표 번호 |
| je_date | DATE | 전기일. 마감 후 전표는 다음 달 초 날짜 (최대 2026-01-05) |
| fiscal_period | VARCHAR | 회계기간. **월 집계 기준** |
| je_type | VARCHAR | 매출 · 원가 · 비용 · 결산 · 수익인식 · 선수금 · 역분개 |
| source | VARCHAR | POS · SCM · 가맹청구 · 급여 · AP · 고정자산 · 수기 |
| ref_doc_no | VARCHAR | 근거 문서 번호. **유일하지 않다** |
| description | VARCHAR | 적요 |
| reversal_of_je_id | VARCHAR | 역분개 전표면 원 전표 번호, 아니면 NULL |

## journal_lines — 전표의 계정 라인 1개 (41,686행, 키 `je_id + line_no`)

| 컬럼 | 타입 | 뜻 / 주의 |
|---|---|---|
| je_id | VARCHAR | 전표 번호 |
| line_no | INTEGER | 라인 순번 |
| account_code | VARCHAR | 계정 코드 (문자) |
| account_name | VARCHAR | 계정 이름 |
| store_id | VARCHAR | 귀속 점포 |
| debit_amount | BIGINT | 차변. 대변 라인이면 NULL |
| credit_amount | BIGINT | 대변. 차변 라인이면 NULL |

## 계정 코드

| 구분 | 코드 |
|---|---|
| 재무상태표 | 1110 현금 · 1120 카드매출채권 · 1130 가맹점 미수금 · 1290 감가상각누계액 · 1410 상품(식자재) · 2110 미지급비용 · 2120 미지급금 · 2150 부가세예수금 · 2310 선수수익 |
| 수익 | 4110 직영점 매출 · 4210 로열티 · 4220 가맹비 · 4230 광고분담금 · 4310 물류 공급 매출 |
| 매출원가 | 5110 직영점 매출원가 · 5310 물류 공급 원가 |
| 판매관리비 | 6110 인건비 · 6120 임차료 · 6130 수도광열비 · 6140 소모품비 · 6150 보험료 · 6160 통신비 · 6210 판매촉진비 · 6220 지급수수료 · 6230 가맹점 지원비 · 6240 교육훈련비 · 6250 가맹점 리뉴얼 지원비 · 6310 감가상각비 |

직영점 계정: 4110 · 5110 · 6110~6160 · 6210 · 6220 · 6310. 가맹점 계정: 4210 · 4220 · 4230 · 4310 · 5310 · 6210 · 6230 · 6240 · 6250.
예산에는 있지만 전표에 한 번도 나오지 않는 계정이 있다 — 계정 목록은 실적이 아니라 예산 · 사전에서 만든다.

## 예시 쿼리

### 월별 본부 매출 (전표 그대로, 역분개 처리는 질문에 맞게)
```sql
SELECT e.fiscal_period,
       SUM(COALESCE(l.credit_amount, 0) - COALESCE(l.debit_amount, 0)) AS revenue
FROM journal_lines l JOIN journal_entries e ON e.je_id = l.je_id
WHERE l.account_code LIKE '4%'
GROUP BY 1 ORDER BY 1
```

### 역분개 쌍 보기 (원 전표와 달이 다른지)
```sql
SELECT r.je_id, r.fiscal_period AS rev_period, o.je_id AS orig_id, o.fiscal_period AS orig_period
FROM journal_entries r JOIN journal_entries o ON o.je_id = r.reversal_of_je_id
WHERE r.fiscal_period <> o.fiscal_period
```

### 가맹비 계약 단위로 보기
```sql
SELECT e.ref_doc_no, COUNT(*) AS months, SUM(l.credit_amount) AS recognized
FROM journal_entries e JOIN journal_lines l ON l.je_id = e.je_id
WHERE e.je_type = '수익인식' AND l.account_code = '4220'
GROUP BY 1
```
