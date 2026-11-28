# 엔티티

## 점포 (store)
- **정의**: 본부가 관리하는 매장 1곳. 직영점(본부가 직접 운영)과 가맹점(가맹점주가 운영, 본부는 로열티 · 광고분담금 · 가맹비 · 물류 공급 매출을 받음)
- **표**: `stores` (300행, 폐점 점포 포함)
- **ID**: `store_id` (S0001 ~ S0300, 오픈 순서대로)
- **구분**: `store_type` = '직영' (95) / '가맹' (205). 가맹점만 `royalty_rate` 가 있다 (0.03 · 0.035 · 0.04)
- **범위 고르기**

| 범위 | 조건 |
|---|---|
| 전체 점포 | `stores` 전부 |
| 기준일에 영업 중 | `open_date <= 기준일 AND (close_date IS NULL OR close_date > 기준일)` |
| 그 달 실적이 있는 점포 | 그 달 `fiscal_period` 의 손익 계정 라인에 `store_id` 가 나온 점포 |
| 예산이 있는 점포 | `budgets` 에 `store_id` 가 나온 점포 (2024년 이전 폐점 점포는 없음) |

영업 중인데 실적이 없는 점포, 폐점 뒤에도 예산이 남은 점포가 있어서 세 범위의 수가 서로 다르다.

## 전표 (journal entry)
- **표**: `journal_entries` (11,584행), **ID**: `je_id`
- **유형** `je_type`: 매출 · 원가 · 비용 · 결산 · 수익인식 · 선수금 · 역분개
- **발생 시스템** `source`: POS · SCM · 가맹청구 · 급여 · AP · 고정자산 · 수기
- **보고 월**: `fiscal_period`. `je_date` 는 기록한 날

## 전표 라인 (journal line)
- **표**: `journal_lines` (41,686행), **키**: `je_id + line_no`
- 한 라인은 차변 또는 대변 중 하나만 갖는다. 전표마다 차변 합 = 대변 합
- `store_id` 는 재무상태표 라인에도 붙어 있다

## 계정 (account)
- **ID**: `account_code` (문자 4자리). 마스터 표가 없고 `account_name` 이 각 행에 있다
- 1 · 2xxx 재무상태표 / 4xxx 수익 / 5xxx 매출원가 / 6xxx 판매관리비. 전체 목록은 `references/tables.md`

## 예산 (budget)
- **표**: `budgets` (29,167행), **키**: `budget_month + store_id + account_code`
- 손익 계정만, 2025-01 ~ 2025-12, 금액은 양수(수익 · 비용 모두)

## 관계

| 부모 → 자식 | 연결 | 카디널리티 |
|---|---|---|
| journal_entries → journal_lines | `je_id` | 1 : 1..N (2~6줄) |
| stores → journal_lines | `store_id` | 1 : 0..N |
| stores → budgets | `store_id` | 1 : 0..N |
| journal_entries(원) → journal_entries(역분개) | `reversal_of_je_id` | 1 : 0..1 |
| budgets ↔ journal_lines | `store_id + account_code + budget_month = fiscal_period` | 조합 키. 손익 계정 실적은 모두 예산 행과 맞는다 |

`erd.html` 에 그림이 있다.
