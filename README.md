# 지표 사전 — 커피 · 음료 프랜차이즈 FP&A

가상의 저가 커피 · 음료 프랜차이즈 본부의 월간 보고용 지표 사전입니다. 데이터는 전부 **수업용 합성 데이터**이고, 실제 회사 · 브랜드와 관계없습니다.

지표마다 **정의서 한 장**이 있고, 화면은 정의서대로만 값을 계산합니다.
정의서(`metrics/` 폴더의 JSON)를 고치거나 새로 넣으면 코드를 고치지 않아도 숫자가 바뀝니다.

## 돌려보기 · 올리기

```
python -m http.server 8010
```

브라우저에서 `http://127.0.0.1:8010/` 을 엽니다. 다른 앱이 이미 쓰는 포트면 다른 번호를 쓰면 됩니다.
처음 열 때 데이터 엔진(DuckDB-WASM)과 글꼴(Pretendard)을 jsdelivr 에서 받습니다. 테이블은 SQL에 나올 때 그 테이블만 받습니다.
파일을 고친 뒤에는 브라우저 캐시 때문에 새로고침(Ctrl+F5)해야 반영됩니다.

올릴 때는 이 폴더를 GitHub 저장소로 만들고 Vercel → Import → Application Preset: Other → Deploy. 서버 함수도 API 키도 없습니다.

## 화면

| 자리 | 보여 주는 것 |
|---|---|
| 맨 위 배너 | 도트 카페 장면. 손님 주문 → 알바생 제조 → 점장 기록. 점장 말풍선에 기준월 지표와 지난달 대비 한마디 |
| 기준월 | 선택 상자 또는 «◀ 12월 ▶» 버튼 (2025-01 ~ 2025-12) |
| «대시보드» 탭 | 핵심 숫자 카드(만 원 단위, 마우스를 올리면 원 단위) · 이달의 점포(매출 1등 · 힘내요 점포) · 1월부터 기준월까지 장사 흐름과 누적액 |
| «지표 카드» 탭 | 정의서 한 장씩. 펼치면 🧮 어떻게 세나요? · 📏 어떤 조건인가요? · 🔀 다르게 세면요?(버린 정의와 비교) · 🚫 이건 못 알려줘요 · 🛠 개발자 보기(SQL · 출처) |
| «메뉴» 탭 | 직영점 메뉴별 판매 잔 수 · 매출 · 배분 원가 · 배분 원가율. 분류 칩, 요약 카드, 장부(4110 · 5110) 대조 한 줄 |
| «계보» 탭 | 어느 테이블에서 어느 지표가 나오는지 |

## 데이터 (`data/`)

| 테이블 | 한 행 | 행 수 |
|---|---|---:|
| `stores` | 점포 1곳 (직영 · 가맹, 폐점 점포 포함) | 300 |
| `budgets` | 점포 × 손익 계정 × 월의 예산 | 29,167 |
| `journal_entries` | 회계 전표 1건 | 11,584 |
| `journal_lines` | 전표 1건의 계정 라인 1개 (차변 또는 대변) | 41,686 |
| `products` | 메뉴 1개 | 22 |
| `menu_sales` | 직영점 × 메뉴 × 월 판매 | 20,737 |

기간은 2025-01 ~ 2025-12 이고, 월은 회계기간(`journal_entries.fiscal_period`)으로 묶습니다. 컬럼 뜻과 회사 규칙은 `docs/데이터_사전.md`, 테이블 관계 그림은 `erd.html` 에 있습니다.

## 지금 들어 있는 정의서 (`metrics/`)

| 정의서 id | 이름 | 화면 짧은 이름 | 2025-12 값 |
|---|---|---|---:|
| `direct_sales_per_store` | 직영점 한 곳당 월 매출 | ☕ 판 돈 | 87,116,443원 |
| `direct_cost_per_store` | 직영점 한 곳당 월 비용 | 🧾 쓴 돈 | 66,967,877원 |
| `direct_profit_per_store` | 직영점 한 곳당 월 손익 (파생: 매출 − 비용) | 💰 남긴 돈 | 20,148,566원 |
| `direct_contribution_per_store` | 직영점 한 곳당 월 공헌이익 | 🥤 재료비 빼고 남은 돈 | 51,201,637원 |

네 장 공통 기준
- 분모: 그 달 손익 계정(4110 · 5110 · 6xxx) 라인이 하나라도 나온 직영점 수 (2025-12 은 89곳)
- 기간: 월 단위, 회계기간 기준
- 거르기: `stores.store_type = '직영'`
- 제외: 역분개 전표와 그 원 전표 둘 다
- 최소 표본: 분모 30곳 미만이면 값을 숨김

## 파일

| 파일 | 하는 일 |
|---|---|
| `metrics/*.json` | ★ **정의서**. 여섯 요소(분자 · 분모 · 기간 · 거르기 · 제외 · 최소 표본)와 그 이유, 계산 SQL, 출처, 버린 정의와 이유. **사람이 정한다** |
| `metrics/index.json` | 화면에 올릴 정의서 파일 이름 목록. 정의서를 새로 만들면 여기에도 한 줄 더한다 |
| `dashboard.json` | «대시보드» 탭 설정. 핵심 숫자(`kpis`) · 장사 흐름(`trends`)에 놓을 정의서 id, 짧은 이름 · 아이콘 · 표시 단위(`display`), 제목 · 문구, 이달의 점포 순위 SQL(`spotlight`) |
| `menu.json` | «메뉴» 탭 설정. 메뉴별 표 SQL, 분류 칩, 배분 원가율 기준(30% · 40%), 요약 카드 문구, 장부 대조 SQL과 문구 |
| `tycoon.json` | 배너 설정. 점장이 말할 지표 id와 문구, 왼쪽 위 안내(전월 대비), 메뉴 비중 SQL |
| `app.js` · `tycoon.js` · `index.html` · `style.css` | 화면. 지표 이름도 «무엇을 셀지»도 들어 있지 않고, 위 JSON 을 읽어 그린다 |
| `data/*.parquet` · `data/*.csv` · `schema.json` | 위 6개 테이블(앱은 parquet 을 읽는다)과 테이블 설명 |
| `docs/데이터_사전.md` | 컬럼 뜻 · 지표 정의 · 회사 규칙 |
| `erd.html` | 값으로 확인한 테이블 관계 그림 |
| `tools/make_data.py` · `tools/make_menu_data.py` | 합성 데이터를 다시 만든다 (메뉴 데이터는 장부를 읽어 맞추므로 두 번째로 실행) |
| `tools/check_metrics.py` | 정의서를 파이썬으로 다시 계산해 화면의 숫자와 맞춰 본다 |
| `tools/duckdb_mcp.py` · `.mcp.json` | Claude Code가 이 폴더의 데이터에 직접 SQL을 돌리는 연결 (읽기 전용) |

`tools/` · `.claude/` · `.mcp.json` 은 배포에서 빠집니다(`.vercelignore`).

## 정의서 한 장의 모양

```json
{
  "id": "direct_sales_per_store",
  "name": "직영점 한 곳당 월 매출",
  "purpose": "무엇을 재려는지 한 문장",
  "kind": "base",
  "unit": "원",
  "scale": 1,
  "elements": {
    "numerator": "…", "denominator": "…", "period": "…", "filter": "…", "exclusion": "…",
    "min_sample": { "value": 30, "reason": "…" },
    "reasons": { "period": "…", "filter": "…", "exclusion": "…" }
  },
  "sql": "SELECT … AS numerator, COUNT(DISTINCT store_id) AS denominator FROM … WHERE e.fiscal_period = '{month}' …",
  "sources": ["journal_lines.account_code", "journal_entries.fiscal_period"],
  "rejected": [ { "name": "버린 정의", "sql": "…", "reason": "버린 이유" } ],
  "unanswerable": "이 지표로 답할 수 없는 것(이유)",
  "decision": null
}
```

- SQL은 `numerator` 열(분모가 있으면 `denominator` 열도)을 돌려줍니다. `{month}` · `{month_start}` · `{month_end}` 는 화면의 기준월로 바뀝니다.
- 분모가 있으면 앱은 기본으로 `numerator ÷ denominator × 100`(%)을 냅니다. **한 곳당 금액처럼 % 가 아닌 지표는 `"scale": 1`, `"unit": "원"` 을 넣습니다.**
- 분모가 `min_sample` 미만인 달은 값을 숨깁니다.
- `"kind": "derived"` 는 다른 정의서를 가져다 씁니다: `"inputs": {"a": "direct_sales_per_store", "b": "direct_cost_per_store"}`, `"formula": "a - b"`. 버린 정의에 SQL이 있으면 파생 지표도 그 값을 계산합니다.
- `elements.reasons` 는 «📏 어떤 조건인가요?» 칩의 이유로 나옵니다. 비어 있으면 «이유가 아직 적혀 있지 않아요» 로 표시합니다.
- 요소가 비어 있으면 카드에 **정의 미완성**이 뜨고, 어느 요소가 비었는지 알려 줍니다.

### 새 정의서를 올리는 순서

1. `metrics/` 에 JSON 을 만들고 `metrics/index.json` 에 파일 이름을 더한다
2. 대시보드에 보이려면 `dashboard.json` 의 `kpis` · `trends` 에 id 를, `display` 에 짧은 이름 · 아이콘을 더한다
3. `python -X utf8 tools/check_metrics.py` 로 «정의서 완성»과 값을 확인한다

## 지키는 것

- **읽기만 합니다.** SELECT · WITH로 시작하는 한 문장만 실행합니다. 정의서나 설정 JSON 에 바꾸는 명령이 들어 있으면 그 칸만 «계산 오류»가 됩니다.
- 화면의 숫자를 낸 SQL은 지표 카드와 메뉴 탭의 «🛠 개발자 보기» 에 있습니다.
- 계산은 브라우저 안에서만 합니다. 데이터는 밖으로 나가지 않습니다.

## 확인한 것

- 파이썬 DuckDB(`tools/check_metrics.py`)와 브라우저 화면이 네 정의서 모두 같은 숫자를 냅니다.
- 정의서 SQL의 분자 · 분모를 조인 없이 원본 테이블에서 따로 센 값과 맞췄습니다(행이 늘지 않음).
- 2025-12 «이달의 점포» 순위와 장사 흐름 누적액(1~12월)이 원본 · 월별 값을 따로 더한 값과 원 단위까지 같습니다.
- 메뉴 판매 합계는 점포 · 월 1,059개 중 1,043개가 장부(4110 · 5110)와 원 단위까지 같습니다. 나머지 16개는 회계에서 전표가 취소되고 다시 발행되지 않은 달이라 POS 금액이 남아 다릅니다(메뉴 탭 맨 아래 장부 대조 줄에 표시).
