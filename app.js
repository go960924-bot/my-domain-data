/* 지표 사전 — 화면.
 *
 * 이 파일에는 지표 이름도, «무엇을 셀지»도 없다. metrics/ 폴더의 정의서(JSON)를 읽고 그대로 계산한다.
 * 정의서를 고치면 코드를 고치지 않아도 카드가 바뀐다.
 *
 * 정의서 한 장(JSON)에 들어 있는 것
 *   name · purpose · unit · kind("base" 테이블에서 계산 | "derived" 다른 지표로 계산)
 *   elements  분자 · 분모 · 기간 · 거르기 · 제외 · 최소 표본 — 빈 요소가 있으면 카드에 «정의 미완성»이 뜬다
 *   sql       numerator(와 denominator) 열을 돌려주는 SELECT. {month} · {month_start} · {month_end} 를 기준월로 바꿔 돌린다
 *   sources   어느 테이블의 어느 컬럼에서 오는지 (계보)
 *   rejected  버린 정의 — 이름 · SQL · 버린 이유. 같은 달 숫자를 나란히 보여 준다
 *   inputs · formula   derived 일 때: 다른 지표의 id 와 계산식 (예: a / b)
 *
 * DuckDB-WASM 이 브라우저 안에서 parquet 을 읽는다. 실행하는 SQL은 전부 «읽기 전용» 검사를 거친다.
 */
import * as duckdb from "https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.32.0/+esm";
import { createTycoon } from "./tycoon.js";

const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const MONTHS = Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, "0")}`);
const S = { db: null, conn: null, loaded: new Set(), schema: null, metrics: [], byId: {}, series: {}, month: "2025-12" };

// ── 엔진 ─────────────────────────────────────────────
async function startEngine() {
  const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles());
  const workerUrl = URL.createObjectURL(new Blob([`importScripts("${bundle.mainWorker}");`], { type: "text/javascript" }));
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(workerUrl));
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  S.db = db;
  S.conn = await db.connect();
}

async function ensureTables(sql) {
  const names = Object.keys(S.schema.tables).filter(t => new RegExp(`\\b${t}\\b`, "i").test(sql));
  for (const t of names) {
    if (S.loaded.has(t)) continue;
    $("#engine").textContent = `테이블 «${t}» 받는 중…`;
    const buf = new Uint8Array(await (await fetch(`data/${t}.parquet`)).arrayBuffer());
    await S.db.registerFileBuffer(`${t}.parquet`, buf);
    await S.conn.query(`CREATE VIEW ${t} AS SELECT * FROM '${t}.parquet'`);
    S.loaded.add(t);
  }
}

const FORBIDDEN = /\b(insert|update|delete|drop|create|alter|attach|detach|copy|pragma|install|load|export|import|call|set)\b/i;
function readOnly(sql) {
  const s = String(sql || "").replace(/--[^\n]*/g, "").trim().replace(/;\s*$/, "").trim();
  if (!s || s.includes(";")) return null;
  if (!/^(select|with)\b/i.test(s)) return null;
  if (FORBIDDEN.test(s.replace(/'[^']*'/g, "''"))) return null;
  return s;
}

function monthParts(m) {
  const [y, mo] = m.split("-").map(Number);
  return { start: `${m}-01`, end: new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10) };
}
function fill(sql, m) {
  const { start, end } = monthParts(m);
  return String(sql).replaceAll("{month_start}", start).replaceAll("{month_end}", end).replaceAll("{month}", m);
}

// 정의의 SQL 한 번 = 한 달의 분자(와 분모)
async function runDef(sql, m) {
  const safe = readOnly(fill(sql, m));
  if (!safe) throw new Error("읽기(SELECT · WITH)만 실행합니다. 한 문장만, 바꾸는 명령 없이.");
  await ensureTables(safe);
  const t = await S.conn.query(safe);
  const names = t.schema.fields.map(f => f.name.toLowerCase());
  if (!names.includes("numerator")) throw new Error("SQL이 numerator 열을 돌려주지 않습니다.");
  const r = t.toArray()[0];
  const get = k => { const f = t.schema.fields.find(x => x.name.toLowerCase() === k); return f ? r[f.name] : null; };
  const num = get("numerator"), den = names.includes("denominator") ? get("denominator") : null;
  return { num: num == null ? null : Number(num), den: den == null ? null : Number(den) };
}

// ── 정의서 읽기 · 점검 ───────────────────────────────────
const ELEMENTS = [["numerator", "분자"], ["denominator", "분모"], ["period", "기간"], ["filter", "거르기"], ["exclusion", "제외"]];
const blank = v => v == null || String(v).trim() === "";

function problems(m) {
  if (m.loadError) return [m.loadError];
  const p = [], e = m.elements || {};
  if (blank(m.name)) p.push("지표 이름이 없다");
  if (blank(m.purpose)) p.push("무엇을 재려는지(purpose)가 없다");
  for (const [k, label] of ELEMENTS) if (blank(e[k])) p.push(`${label}가 비어 있다`);
  if (!e.min_sample || blank(e.min_sample.reason)) p.push("최소 표본과 그 이유가 비어 있다");
  if (m.kind === "derived") {
    if (!m.inputs || blank(m.formula)) p.push("계산식(inputs · formula)이 없다");
    else for (const id of Object.values(m.inputs)) if (!S.byId[id]) p.push(`가져다 쓰는 지표 «${id}»가 사전에 없다`);
  } else {
    if (blank(m.sql)) p.push("계산 SQL이 없다");
    if (!(m.sources || []).length) p.push("출처(sources)가 없다");
  }
  const rej = m.rejected || [];
  if (!rej.length) p.push("버린 정의가 없다");
  rej.forEach((r, i) => {
    if (blank(r.name)) p.push(`버린 정의 ${i + 1}의 이름이 없다`);
    if (blank(r.reason)) p.push(`버린 정의 «${r.name || i + 1}»의 이유가 비어 있다`);
    if (m.kind !== "derived" && blank(r.sql)) p.push(`버린 정의 «${r.name || i + 1}»의 SQL이 없다`);
  });
  return p;
}

async function loadMetrics() {
  const names = await (await fetch("metrics/index.json")).json();
  const out = [];
  for (const n of names) {
    try {
      const j = await (await fetch(`metrics/${encodeURIComponent(n)}`)).json();
      out.push({ ...j, file: n });
    } catch (err) {
      out.push({ id: n, name: n, file: n, loadError: `정의서 파일을 읽지 못했다: ${err.message}` });
    }
  }
  S.metrics = out;
  S.byId = Object.fromEntries(out.map(m => [m.id, m]));
}

// ── 계산 ─────────────────────────────────────────────
function valueOf(m, num, den) {
  const scale = m.scale ?? (den != null ? 100 : 1);
  if (den != null) return den === 0 ? null : (num / den) * scale;
  return num == null ? null : num * scale;
}
function hidden(m, num, den) {
  const ms = m.elements?.min_sample;
  if (!ms || ms.value == null) return false;
  const basis = ms.applies_to === "numerator" ? num : (den ?? num);
  return basis != null && basis < ms.value;
}
function evalFormula(f, vars) {
  if (!/^[a-z0-9_+\-*/().\s]+$/i.test(f)) throw new Error("계산식에는 변수 · 숫자 · + − × ÷ ( )만 쓸 수 있습니다.");
  const ids = f.match(/[a-z_][a-z0-9_]*/gi) || [];
  for (const id of ids) if (!(id in vars)) throw new Error(`계산식의 «${id}»가 inputs에 없습니다.`);
  const v = Function(...Object.keys(vars), `"use strict"; return (${f});`)(...Object.values(vars));
  return Number.isFinite(v) ? v : null;
}

async function seriesOf(id, stack = []) {
  if (S.series[id]) return S.series[id];
  const m = S.byId[id];
  if (stack.includes(id)) throw new Error(`지표가 서로를 가져다 씁니다: ${[...stack, id].join(" → ")}`);
  const res = { months: {}, rej: [], error: null };
  S.series[id] = res;
  if (m.loadError || problems(m).some(p => /SQL이 없다|계산식|사전에 없다/.test(p))) {
    res.error = "정의서가 완성되지 않아 계산하지 않았습니다.";
    return res;
  }
  try {
    if (m.kind === "derived") {
      const inp = {};
      for (const [k, sid] of Object.entries(m.inputs)) inp[k] = await seriesOf(sid, [...stack, id]);
      for (const mo of MONTHS) {
        const vars = {};
        let ok = true;
        for (const [k, s] of Object.entries(inp)) { const v = s.months[mo]?.value; if (v == null) ok = false; vars[k] = v; }
        res.months[mo] = { value: ok ? evalFormula(m.formula, vars) : null, parts: vars };
      }
    } else {
      for (const mo of MONTHS) {
        const { num, den } = await runDef(m.sql, mo);
        res.months[mo] = { num, den, value: hidden(m, num, den) ? null : valueOf(m, num, den), hidden: hidden(m, num, den) };
      }
    }
    // 버린 정의도 SQL이 있으면 같은 달 값을 낸다 (파생 지표의 버린 정의 포함)
    for (const r of m.rejected || []) {
      if (blank(r.sql)) continue;
      const row = { name: r.name, months: {} };
      for (const mo of MONTHS) { const { num, den } = await runDef(r.sql, mo); row.months[mo] = valueOf(m, num, den); }
      res.rej.push(row);
    }
  } catch (err) {
    res.error = err.message;
  }
  return res;
}

// ── 화면 ─────────────────────────────────────────────
const hasDen = m => Object.values(S.series[m.id]?.months || {}).some(x => x.den != null);
const unitOf = m => m.unit ?? (hasDen(m) ? "%" : "");
// 금액(원)은 소수점 없이, 비율(%)은 한 자리. 정의서에 decimals 가 있으면 그것을 따른다.
const decimalsOf = m => m.decimals ?? (unitOf(m) === "원" ? 0 : hasDen(m) ? 1 : 0);
function fmt(v, m) {
  if (v == null) return "—";
  const d = decimalsOf(m);
  return v.toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d });
}
// 그래프 세로축 눈금용 짧은 표기. 큰 금액은 «만 · 억» 단위로 줄여 축 글자가 잘리지 않게 한다.
function axisFmt(v, m) {
  if (v == null) return "—";
  if (unitOf(m) === "원" && Math.abs(v) >= 1e8) return `${(v / 1e8).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}억`;
  if (unitOf(m) === "원" && Math.abs(v) >= 1e4) return `${Math.round(v / 1e4).toLocaleString("ko-KR")}만`;
  return fmt(v, m);
}



// ── 지표 카드 탭 ─────────────────────────────────────
// 접힌 카드: 아이콘 + 짧은 이름 → 큰 값(원 단위) → 전월 대비 알약. 짧은 이름 · 아이콘은 대시보드와 같은 dashboard.json 의 display.
// 펼친 카드: 🧮 어떻게 세나요? · 📏 어떤 조건인가요? · 🔀 다르게 세면요? · 🚫 이건 못 알려줘요 · 🛠 개발자 보기(접힘).
// 글은 모두 정의서에서 온다. 규칙과 이유는 두 줄(굵은 규칙 + 작은 회색 이유)로 나눈다.

// 괄호 밖의 구분자로만 나눈다: "객단가(결제 건수 · 고객 수가 없다) · 메뉴별 매출" → 2개
function splitTop(text, sep) {
  const out = []; let depth = 0, buf = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++; else if (ch === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && text.startsWith(sep, i)) { out.push(buf.trim()); buf = ""; i += sep.length - 1; continue; }
    buf += ch;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}
// "항목(이유)" → { rule: 항목, why: 이유 }
function ruleWhy(text) {
  const t = String(text || "").trim(), mm = t.match(/^(.*?)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)$/);
  return mm && mm[1] ? { rule: mm[1], why: mm[2] } : { rule: t, why: "" };
}
const twoLine = (rule, why, cls = "") => `<span class="tl ${cls}"><b>${esc(rule)}</b>${why ? `<small>${esc(why)}</small>` : ""}</span>`;
const nameOf = id => dispOf(id).short || S.byId[id]?.name || id;
const OPS = { "-": "−", "+": "+", "*": "×", "/": "÷", "(": "(", ")": ")" };

// 🧮 어떻게 세나요?
function howBlock(m, s) {
  const e = m.elements || {}, cur = s?.months[S.month], d = dispOf(m.id);
  let blocks, line = "";
  if (m.kind === "derived" && m.formula) {
    const toks = String(m.formula).match(/[a-z_][a-z0-9_]*|[0-9.]+|[-+*/()]/gi) || [];
    blocks = toks.map(t => {
      if (OPS[t]) return `<span class="op">${OPS[t]}</span>`;
      const id = m.inputs?.[t];
      if (!id) return `<span class="op">${esc(t)}</span>`;
      return `<span class="fblock"><span class="f-lab">${esc(dispOf(id).icon || "")} ${esc(nameOf(id))}</span><span class="f-txt">${esc(S.byId[id]?.name || id)}</span></span>`;
    }).join("");
    if (cur && cur.value != null) {
      const parts = toks.map(t => OPS[t] ? ` ${OPS[t]} ` : m.inputs?.[t] ? exactOf(cur.parts?.[t], m) : t).join("");
      line = `${parts} = ${exactOf(cur.value, m)}`;
    }
  } else {
    const num = `<span class="fblock"><span class="f-lab">분자</span><span class="f-txt">${esc(e.numerator || "비어 있음")}</span></span>`;
    const hasD = cur?.den != null || (!blank(e.denominator) && !/^없음/.test(e.denominator));
    blocks = hasD ? `${num}<span class="op">÷</span><span class="fblock"><span class="f-lab">분모</span><span class="f-txt">${esc(e.denominator || "비어 있음")}</span></span>` : num;
    if (cur && !cur.hidden && cur.value != null) {
      line = cur.den != null ? `${cur.num.toLocaleString("ko-KR")} ÷ ${cur.den.toLocaleString("ko-KR")}${d.den_unit || ""} = ${exactOf(cur.value, m)}` : exactOf(cur.value, m);
    } else if (cur?.hidden) line = `분모가 ${cur.den?.toLocaleString("ko-KR")}${d.den_unit || ""}이라 최소 표본보다 적어서 값을 숨겼어요`;
  }
  return `<section class="cbox"><h4>🧮 어떻게 세나요?</h4>
    <div class="formula">${blocks}</div>
    ${line ? `<p class="f-now"><span>${esc(monLabel())} 실제 숫자</span><b class="num">${esc(line)}</b></p>` : ""}
  </section>`;
}

// 📏 어떤 조건인가요? 칩에 마우스를 올리거나 누르면 이유(회색 줄)가 보인다.
function condBlock(m) {
  const e = m.elements || {}, reasons = e.reasons || {}, d = dispOf(m.id);
  const none = "정의서에 이유가 아직 적혀 있지 않아요";
  const chip = (icon, label, rule, why) => `<span class="rchip" tabindex="0" role="button" aria-label="${esc(label)}: ${esc(rule)}">
      <span class="r-lab">${icon} ${esc(label)}</span><b class="r-rule">${esc(rule || "비어 있음")}</b><small class="r-why">${esc(why || none)}</small></span>`;
  const ms = e.min_sample || {};
  const msRule = ms.value == null ? "따로 두지 않아요" : `분모 ${ms.value.toLocaleString("ko-KR")}${d.den_unit || ""} 미만이면 숨겨요`;
  return `<section class="cbox"><h4>📏 어떤 조건인가요? <span class="h-hint">칩에 마우스를 올리거나 누르면 이유가 보여요</span></h4>
    <div class="rchips">
      ${chip("📅", "기간", e.period, reasons.period)}
      ${chip("🔍", "거르기", e.filter, reasons.filter)}
      ${chip("✂️", "제외", e.exclusion, reasons.exclusion)}
      ${chip("👥", "최소 표본", msRule, ms.reason)}
    </div>
  </section>`;
}

// 🔀 다르게 세면요? 채택 정의와 버린 정의를 같은 달 값의 가로 막대로.
function altBlock(m, s) {
  const cur = s?.months[S.month], mine = cur && !cur.hidden ? cur.value : null;
  const rows = [{ name: "우리가 쓰는 정의", why: m.purpose, v: mine, adopt: true },
    ...(m.rejected || []).map(r => ({ name: r.name, why: r.reason || "버린 이유가 적혀 있지 않아요", v: s?.rej.find(x => x.name === r.name)?.months[S.month] ?? null }))];
  const max = Math.max(...rows.map(r => Math.abs(r.v ?? 0)), 1);
  const items = rows.map(r => {
    const diff = !r.adopt && r.v != null && mine != null ? r.v - mine : null;
    const diffTxt = diff == null ? "" : diff === 0 ? "같아요" : `${diff > 0 ? "+" : "−"}${fmt(Math.abs(diff), m)}${unitOf(m)}`;
    return `<li class="alt${r.adopt ? " adopt" : ""}">
      <div class="a-top">${twoLine(`${r.adopt ? "★ " : ""}${r.name}`, r.why)}<span class="a-val num">${r.v == null ? "값 없음" : esc(exactOf(r.v, m))}${diffTxt ? `<small>${esc(diffTxt)}</small>` : ""}</span></div>
      <div class="a-bar"><i class="${r.v != null && r.v < 0 ? "neg" : ""}" style="width:${r.v == null ? 0 : (Math.abs(r.v) / max * 100).toFixed(1)}%"></i></div>
    </li>`;
  }).join("");
  return `<section class="cbox"><h4>🔀 다르게 세면요? <span class="h-hint">${esc(monLabel())} 값으로 비교</span></h4><ul class="alts">${items}</ul></section>`;
}

// 🚫 이건 못 알려줘요
function cantBlock(m) {
  if (blank(m.unanswerable)) return "";
  const items = splitTop(m.unanswerable, " · ").map(t => { const x = ruleWhy(t); return `<li>${twoLine(x.rule, x.why)}</li>`; }).join("");
  return `<section class="cbox"><h4>🚫 이건 못 알려줘요</h4><ul class="cants">${items}</ul></section>`;
}

// 🛠 개발자 보기: SQL · 출처 · 정의서 파일
function devBlock(m) {
  const chips = [...(m.sources || []).map(x => `<span class="chip tb">${esc(x)}</span>`),
    ...Object.values(m.inputs || {}).map(id => `<span class="chip mt">${esc(S.byId[id]?.name || id)}</span>`)].join("") || `<span class="muted small">출처가 적혀 있지 않아요</span>`;
  const used = S.metrics.filter(o => Object.values(o.inputs || {}).includes(m.id)).map(o => `<span class="chip mt">${esc(o.name)}</span>`).join("");
  const sqls = [m.sql ? `<p class="label">채택한 정의 SQL</p><pre>${esc(m.sql)}</pre>` : "",
    ...(m.rejected || []).filter(r => r.sql).map(r => `<p class="label">버린 정의 SQL · ${esc(r.name)}</p><pre>${esc(r.sql)}</pre>`)].join("");
  return `<details class="dev"><summary>🛠 개발자 보기</summary>
    <p class="label">출처</p><div class="chips">${chips}</div>
    ${used ? `<p class="label">이 지표를 가져다 쓰는 지표</p><div class="chips">${used}</div>` : ""}
    <p class="label">정의서 파일</p><p><code>metrics/${esc(m.file)}</code> · id <code>${esc(m.id)}</code></p>
    ${m.decision ? `<p class="label">결정 기록</p><p class="small">${esc(m.decision)}</p>` : ""}
    ${sqls}
  </details>`;
}

function cardHtml(m) {
  const s = S.series[m.id];
  const probs = problems(m);
  const st = monthState(s, S.month);
  let value;
  if (st.kind === "wait") value = `<p class="c-val none">${esc(dText("wait", "계산 중…"))}</p>`;
  else if (st.kind === "error") value = `<p class="c-val none">${esc(dText("error", "계산 못 함"))}</p>`;
  else if (st.kind === "hidden") value = `<p class="c-val none">${esc(dText("hidden", "표시 안 함"))}</p>`;
  else value = `<p class="c-val"><span class="num">${esc(fmt(st.v, m))}</span><small>${esc(unitOf(m))}</small></p>${prevPill(m.id, m, s, true)}`;
  const warn = s?.error ? `<span class="pill warn">계산 오류</span>` : probs.length ? `<span class="pill warn">정의 미완성 ${probs.length}</span>` : "";

  return `<details class="mcard" data-id="${esc(m.id)}">
    <summary>
      ${cardHead(m.id, m)}
      <div class="m-val">${value}</div>
      ${warn}
      <span class="m-open" aria-hidden="true"></span>
    </summary>
    <div class="body">
      ${m.purpose ? `<p class="m-purpose">${esc(m.name)}<small>${esc(m.purpose)}</small></p>` : ""}
      ${probs.length ? `<div class="alert"><b>정의서에 빠진 곳이 있어요</b><ul>${probs.map(p => `<li>${esc(p)}</li>`).join("")}</ul></div>` : ""}
      ${s?.error ? `<div class="alert"><b>계산하지 못했어요</b><br>${esc(s.error)}</div>` : ""}
      <div class="cboxes">
        ${howBlock(m, s)}
        ${condBlock(m)}
        ${s && !s.error ? altBlock(m, s) : ""}
        ${cantBlock(m)}
      </div>
      ${devBlock(m)}
    </div>
  </details>`;
}

function renderCards() {
  const open = new Set([...document.querySelectorAll(".mcard[open]")].map(d => d.dataset.id));
  $("#cards").innerHTML = S.metrics.length ? S.metrics.map(cardHtml).join("")
    : `<p class="muted">metrics/ 폴더에 정의서가 없습니다. 정의서를 넣고 metrics/index.json에 파일 이름을 적으면 카드가 생깁니다.</p>`;
  document.querySelectorAll(".mcard").forEach(d => { if (open.has(d.dataset.id)) d.open = true; });
}

// ── 계보 ─────────────────────────────────────────────
function renderLineage() {
  const base = S.metrics.filter(m => m.kind !== "derived");
  const derived = S.metrics.filter(m => m.kind === "derived");
  const cols = {};
  for (const m of base) for (const src of m.sources || []) { const [t, c] = src.split("."); (cols[t] ??= new Set()).add(c || ""); }
  const tables = Object.keys(cols).sort();
  const W = 230, H = 46, GX = 90, GY = 16;
  const colX = [0, W + GX, 2 * (W + GX)];
  const pos = {};
  tables.forEach((t, i) => pos["t:" + t] = { x: colX[0], y: i * (H + GY) });
  base.forEach((m, i) => pos["m:" + m.id] = { x: colX[1], y: i * (H + GY) });
  derived.forEach((m, i) => pos["m:" + m.id] = { x: colX[2], y: i * (H + GY) });
  const rows = Math.max(tables.length, base.length, derived.length, 1);
  const width = (derived.length ? 3 : 2) * W + (derived.length ? 2 : 1) * GX + 4, height = rows * (H + GY);
  const edge = (a, b) => { const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, c = (x2 - x1) / 2;
    return `<path class="edge" d="M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}"/>`; };
  let edges = "";
  for (const m of base) for (const t of new Set((m.sources || []).map(s => s.split(".")[0]))) if (pos["t:" + t]) edges += edge(pos["t:" + t], pos["m:" + m.id]).replace('class="edge"', `class="edge" data-t="${esc(t)}"`);
  for (const m of derived) for (const id of Object.values(m.inputs || {})) if (pos["m:" + id]) edges += edge(pos["m:" + id], pos["m:" + m.id]);
  const node = (p, cls, title, sub, attrs = "") => `<g class="nd ${cls}" transform="translate(${p.x},${p.y})"${attrs}><rect width="${W}" height="${H}" rx="8"/><text x="12" y="20" class="n1">${esc(title)}</text><text x="12" y="37" class="n2">${esc(sub)}</text></g>`;
  const nodes = tables.map(t => node(pos["t:" + t], "tb", t, (j => j.length > 34 ? j.slice(0, 33) + "…" : j)([...cols[t]].filter(Boolean).join(" · ")),
      ` data-t="${esc(t)}" role="button" tabindex="0" aria-pressed="false" aria-label="${esc(t)} 테이블을 쓰는 지표와 각 지표의 SQL 보기"`))
    .concat(base.map(m => node(pos["m:" + m.id], "mt", m.name, `정의서 ${problems(m).length ? "미완성" : "완성"}`)))
    .concat(derived.map(m => node(pos["m:" + m.id], "dv", m.name, m.formula || "")));
  $("#lineage").innerHTML = `<div class="scroll"><svg class="lin" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="테이블에서 지표로 가는 계보">${edges}${nodes.join("")}</svg></div>
    <div id="lin-detail" class="lin-detail"><p class="small muted">왼쪽 테이블 상자를 누르면, 그 테이블을 쓰는 지표(소비자)마다 따로 들고 있는 SQL을 여기에 보여 줍니다.</p></div>`;
  document.querySelectorAll(".lin .nd.tb").forEach(g => {
    const pick = () => selectTable(g.dataset.t);
    g.addEventListener("click", pick);
    g.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
  });
}

// 테이블 하나를 고르면: 그 테이블을 직접 쓰는 지표마다 자기 SQL을, 그 지표를 가져다 쓰는 지표는 간접 소비자로 보여 준다
function selectTable(t) {
  const already = document.querySelector(`.lin .nd.tb[data-t="${CSS.escape(t)}"]`)?.getAttribute("aria-pressed") === "true";
  document.querySelectorAll(".lin .nd.tb").forEach(g => g.setAttribute("aria-pressed", String(!already && g.dataset.t === t)));
  document.querySelectorAll(".lin .edge[data-t]").forEach(p => p.classList.toggle("on", !already && p.dataset.t === t));
  const box = $("#lin-detail");
  if (already) { box.innerHTML = `<p class="small muted">왼쪽 테이블 상자를 누르면, 그 테이블을 쓰는 지표(소비자)마다 따로 들고 있는 SQL을 여기에 보여 줍니다.</p>`; return; }

  const direct = S.metrics.filter(m => m.kind !== "derived" && (m.sources || []).some(s => s.split(".")[0] === t));
  const directIds = new Set(direct.map(m => m.id));
  const indirect = S.metrics.filter(m => m.kind === "derived" && Object.values(m.inputs || {}).some(id => directIds.has(id)));

  const directHtml = direct.map(m => {
    const used = (m.sources || []).filter(s => s.split(".")[0] === t).map(s => s.split(".")[1]).filter(Boolean);
    return `<div class="consumer">
      <p class="c-head"><b>${esc(m.name)}</b> <code class="muted small">${esc(m.id)}</code></p>
      <div class="chips"><span class="muted small">이 테이블에서 쓰는 컬럼</span>${used.map(c => `<span class="chip tb">${esc(c)}</span>`).join("") || `<span class="muted small">출처에 컬럼이 적혀 있지 않다</span>`}</div>
      <p class="label">이 지표가 따로 들고 있는 SQL</p><pre>${esc(m.sql || "")}</pre>
      <p class="small muted">정의서 파일: <code>metrics/${esc(m.file)}</code></p>
    </div>`;
  }).join("");

  const indirectHtml = indirect.length ? `<h3>간접 소비자</h3><p class="small muted">SQL 없이 위 지표를 가져다 써요</p>` + indirect.map(m =>
    `<div class="consumer"><p class="c-head"><b>${esc(m.name)}</b> <code class="muted small">${esc(m.id)}</code></p>
      <p class="small"><code>${esc(m.formula || "")}</code></p><p class="small muted">${Object.entries(m.inputs || {}).map(([k, id]) => `${esc(k)} = ${esc(S.byId[id]?.name || id)}`).join(" · ")}</p></div>`).join("") : "";

  box.innerHTML = `<h3><code>${esc(t)}</code>를 쓰는 지표 ${direct.length}개</h3><p class="small muted">지표마다 SQL을 따로 둬요. 테이블 조건을 바꾸면 아래 SQL을 하나씩 모두 봐야 해요.</p>
    ${directHtml || `<p class="muted small">이 테이블을 출처로 적은 지표가 없습니다.</p>`}
    ${indirectHtml}`;
}

// ── 대시보드 ──────────────────────────────────────────
// 배치는 dashboard.json(지표 id 목록)에서만 읽는다. 숫자는 카드와 같은 S.series(정의서 계산 결과)를 그대로 쓴다. 여기서 SQL은 돌리지 않는다.
async function loadDashboard() {
  try {
    const j = await (await fetch("dashboard.json")).json();
    S.dash = { kpis: Array.isArray(j.kpis) ? j.kpis : [], trends: Array.isArray(j.trends) ? j.trends : [],
      display: j.display || {}, titles: j.titles || {}, texts: j.texts || {}, spotlight: j.spotlight || null };
  } catch (err) {
    S.dash = { error: `dashboard.json을 읽지 못했다: ${err.message}`, kpis: [], trends: [], display: {}, titles: {}, texts: {}, spotlight: null };
  }
}

// 대시보드 표기: 짧은 이름 · 아이콘 · 표시 단위(예: 만원)는 dashboard.json 의 display 에서만 온다.
// 정확한 원 단위 값은 title(마우스를 올리면 보이는 글)로 남긴다. «지표 카드» 탭은 이 표기를 쓰지 않는다.
const dispOf = id => S.dash?.display?.[id] || {};
const dText = (k, fb) => S.dash?.texts?.[k] ?? fb;
const monLabel = () => `${Number(S.month.slice(5))}월`;
function dispNum(v, id, m) {
  const d = dispOf(id);
  if (v == null) return { n: "—", unit: "" };
  if (d.divisor) return { n: Math.round(v / d.divisor).toLocaleString("ko-KR"), unit: d.unit ?? "" };
  return { n: fmt(v, m), unit: d.unit ?? unitOf(m) };
}
const exactOf = (v, m) => v == null ? "" : `${fmt(v, m)}${unitOf(m)}`;
const shortOf = (v, id, m) => { const x = dispNum(v, id, m); return `${x.n}${dispOf(id).pill_unit ?? x.unit}`; };

const idTag = id => `<code class="def-id" title="정의서 id">${esc(id)}</code>`;
function missingTile(id, cls) {
  return `<div class="${cls} missing"><div class="d-head"><b>사전에 없는 지표</b>${idTag(id)}</div><p class="small muted">dashboard.json의 id «${esc(id)}»와 같은 정의서가 metrics/에 없습니다.</p></div>`;
}
// 한 달 값의 상태: 계산 중 · 계산 못 함 · 표시 안 함(최소 표본 미만) · 값
function monthState(s,mo) {
  if (!s) return { kind: "wait" };
  if (s.error) return { kind: "error" };
  const c = s.months[mo];
  if (!c) return { kind: "wait" };
  if (c.hidden) return { kind: "hidden", c };
  return { kind: "value", c, v: c.value };
}

// 카드 머리: 아이콘 + 짧은 이름 (짧은 이름이 없으면 정의서 이름). 풀이(hint)는 마우스를 올리면 보인다.
function cardHead(id, m, extra = "") {
  const d = dispOf(id);
  return `<div class="c-head">${d.icon ? `<span class="c-ico" aria-hidden="true">${esc(d.icon)}</span>` : ""}<b class="c-name" title="${esc(d.hint || m.name)}">${esc(d.short || m.name)}</b>${extra}</div>`;
}
// 전월 대비 알약: ▲ 민트 / ▼ 캐러멜. 정확한 차이는 title 로.
function prevPill(id, m, s, exactUnits = false) {
  const i = MONTHS.indexOf(S.month), cur = monthState(s, S.month);
  if (cur.kind !== "value") return "";
  const label = `<em>${esc(dText("prev_label", "전월 대비"))}</em>`;
  if (i <= 0) return `<span class="c-pill flat">${esc(dText("first", "첫 달이라 비교할 달이 없어요"))}</span>`;
  const prev = monthState(s, MONTHS[i - 1]);
  if (prev.kind !== "value" || prev.v == null) return "";
  const diff = cur.v - prev.v, shown = exactUnits ? fmt(Math.abs(diff), m) : dispNum(Math.abs(diff), id, m).n;
  const exact = `${label.replace(/<[^>]+>/g, "")} ${diff > 0 ? "+" : diff < 0 ? "−" : ""}${exactOf(Math.abs(diff), m)}`;
  if (shown === "0") return `<span class="c-pill flat" title="${esc(exact)}">${label} ${esc(dText("same", "지난달과 같아요"))}</span>`;
  return `<span class="c-pill ${diff > 0 ? "up" : "down"}" title="${esc(exact)}">${label} ${diff > 0 ? "▲" : "▼"} ${esc(exactUnits ? exactOf(Math.abs(diff), m) : shortOf(Math.abs(diff), id, m))}</span>`;
}

function kpiTile(id) {
  const m = S.byId[id];
  if (!m) return missingTile(id, "kcard");
  const s = S.series[id], st = monthState(s, S.month);
  const probs = problems(m);
  let main;
  if (st.kind === "wait") main = `<p class="c-val none">${esc(dText("wait", "계산 중…"))}</p>`;
  else if (st.kind === "error") main = `<p class="c-val none">${esc(dText("error", "계산 못 함"))}</p>`;
  else if (st.kind === "hidden") main = `<p class="c-val none" title="분모 ${st.c.den?.toLocaleString("ko-KR")}&#10;최소 표본 ${m.elements.min_sample.value.toLocaleString("ko-KR")} 미만이라 숨겼어요">${esc(dText("hidden", "표시 안 함"))}</p>`;
  else {
    const x = dispNum(st.v, id, m);
    main = `<p class="c-val" title="${esc(exactOf(st.v, m))}"><span class="num">${esc(x.n)}</span><small>${esc(x.unit)}</small></p>${prevPill(id, m, s)}`;
  }
  return `<div class="kcard">
    ${cardHead(id, m)}
    ${main}
    ${probs.length ? `<span class="pill warn">정의 미완성 ${probs.length}</span>` : ""}
  </div>`;
}

// ── 이달의 점포 ──────────────────────────────────────
// 순위를 내는 SQL · 제목 · 문구는 dashboard.json 의 spotlight 에만 있다. 여기서는 결과(name · region · amount)를 그린다.
// 기준월마다 한 번만 계산해 S.spot 에 두고, 대시보드를 다시 그릴 때는 그 결과를 쓴다.
async function loadSpotlight() {
  const c = S.dash?.spotlight, month = S.month;
  if (!c || !S.conn) return;
  S.spot ??= {};
  if (S.spot[month]) return;
  try {
    const boards = [];
    for (const b of c.boards || []) boards.push((await queryRows(b.sql, month)).rows);
    const n = c.excluded_sql ? Number((await queryRows(c.excluded_sql, month)).rows[0]?.n ?? 0) : 0;
    S.spot[month] = { boards, excluded: n };
  } catch (err) { S.spot[month] = { error: err.message }; }
  if (S.month === month) renderDashboard();
}

function spotHtml() {
  const c = S.dash?.spotlight;
  if (!c) return "";
  const r = S.spot?.[S.month], title = (k, fb) => tyFill(c[k] ?? fb, null, null);
  const money = v => {
    const n = c.divisor ? Math.round(v / c.divisor) : v;
    return `${n < 0 ? "−" : ""}${Math.abs(n).toLocaleString("ko-KR")}${c.unit ?? ""}`;
  };
  const exact = v => `${v < 0 ? "−" : ""}${Math.abs(Math.round(v)).toLocaleString("ko-KR")}원`;
  let body;
  if (!r) body = `<p class="c-wait">${esc(c.loading || "계산 중…")}</p>`;
  else if (r.error) body = `<p class="c-wait">${twoLine(dText("error", "계산 못 함"), r.error)}</p>`;
  else body = `<div class="spots">${(c.boards || []).map((b, bi) => {
    const rows = r.boards[bi] || [];
    const items = rows.map((row, i) => {
      const neg = row.amount < 0 && b.negative_badge;
      return `<li class="s-row${neg ? " neg" : ""}">
        <span class="s-rank">${esc((b.ranks || [])[i] ?? String(i + 1))}</span>
        <span class="s-who"><b>${esc(row.name)}</b><span class="s-reg">${esc(row.region)}</span></span>
        <span class="s-amt num" title="${esc(exact(row.amount))}">${neg ? `<em class="s-neg">${esc(b.negative_badge)}</em>` : ""}${esc(money(row.amount))}</span>
      </li>`;
    }).join("");
    return `<section class="scard">
      <div class="c-head">${b.icon ? `<span class="c-ico" aria-hidden="true">${esc(b.icon)}</span>` : ""}<b class="c-name">${esc(b.title)}</b>${b.label ? `<span class="s-lab">${esc(b.label)}</span>` : ""}</div>
      ${b.quip ? `<p class="s-quip">${esc(b.quip)}</p>` : ""}
      <ol class="s-list">${items || `<li class="c-wait">순위를 낼 점포가 없어요</li>`}</ol>
    </section>`;
  }).join("")}</div>
  ${r.excluded > 0 && c.excluded_text ? `<p class="s-ex">${esc(title("excluded_text").replaceAll("{n}", r.excluded.toLocaleString("ko-KR")))}</p>`
    : c.excluded_none ? `<p class="s-ex">${esc(title("excluded_none"))}</p>` : ""}`;
  return `<div class="d-title"><h2>${esc(title("title", "이달의 점포"))}</h2>${c.sub ? `<p>${esc(title("sub"))}</p>` : ""}</div>${body}`;
}

// 대시보드 추이 그래프: 세로 눈금은 없애고 바닥선 하나만. 값 글자는 기준월(진하게)과 최고 · 최저 달만, 만 단위로.
// 비율(분모가 있는) 지표는 선, 개수 · 합계 지표는 막대. 어느 쪽인지는 계산 결과로 정한다.
function trendChart(m, s, id) {
  const vals = MONTHS.map(mo => { const st = monthState(s, mo); return st.kind === "value" ? st.v : null; });
  const hid = MONTHS.map(mo => !!s.months[mo]?.hidden);
  const nums = vals.filter(v => v != null);
  if (!nums.length) return `<p class="small muted">표시할 값이 없습니다.</p>`;
  const ratio = hasDen(m), cur = MONTHS.indexOf(S.month);
  const W = 440, H = 176, L = 10, R = 10, T = 30, B = 26;
  let lo = ratio ? Math.min(...nums) : Math.min(0, ...nums), hi = Math.max(...nums);
  if (ratio) { const pad = (hi - lo) * 0.3 || 1; lo -= pad; hi += pad * 0.4; }
  const step = (W - L - R) / 12, cx = i => L + step * (i + 0.5);
  const y = v => T + (1 - (v - lo) / ((hi - lo) || 1)) * (H - T - B);
  const base = `<line class="g" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`;
  const xs = MONTHS.map((mo, i) => `<text class="t${i === cur ? " cur-t" : ""}${i % 2 && i !== cur ? " ev" : ""}" x="${cx(i).toFixed(1)}" y="${H - 8}" text-anchor="middle">${i + 1}월</text>`).join("");
  const tip = (v, i) => `<title>${MONTHS[i]} ${esc(exactOf(v, m))}</title>`;
  let marks;
  if (ratio) {
    const pts = vals.map((v, i) => v == null ? null : `${cx(i).toFixed(1)},${y(v).toFixed(1)}`).filter(Boolean).join(" ");
    marks = `<polyline class="ln l0" points="${pts}"/>` + vals.map((v, i) => v == null ? "" : `<circle class="pt${i === cur ? " on" : ""}" cx="${cx(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="${i === cur ? 6 : 3.5}">${tip(v, i)}</circle>`).join("");
  } else {
    const bw = step * 0.6;
    marks = vals.map((v, i) => v == null ? "" : `<rect class="bar${i === cur ? " on" : ""}" x="${(cx(i) - bw / 2).toFixed(1)}" y="${Math.min(y(v), y(0)).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.abs(y(0) - y(v)).toFixed(1)}" rx="3">${tip(v, i)}</rect>`).join("");
  }
  // 값 글자: 기준월 + 최고 · 최저 달(기준월 바로 옆 달은 글자가 겹치니 뺀다). 양 끝 달은 안쪽으로 붙인다.
  const iMax = vals.indexOf(Math.max(...nums)), iMin = vals.indexOf(Math.min(...nums));
  const labelAt = (i, cls, below = false) => {
    const v = vals[i]; if (v == null) return "";
    const anchor = i >= 10 ? "end" : i <= 1 ? "start" : "middle";
    const lx = anchor === "end" ? cx(i) + step / 2 : anchor === "start" ? cx(i) - step / 2 : cx(i);
    const ly = below ? y(v) + 20 : y(v) - (i === cur ? 11 : 8);           // 선그래프의 최저점은 선과 겹치지 않게 점 아래에
    return `<text class="${cls}" x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}">${esc(shortOf(v, id, m))}</text>`;
  };
  const labels = [...new Set([iMax, iMin])].filter(i => Math.abs(i - cur) > 1)
    .map(i => labelAt(i, "vlabel minor", ratio && i === iMin && iMin !== iMax)).join("") + labelAt(cur, "vlabel");
  const note = hid.some(Boolean) ? `<p class="t-note">${twoLine(dText("hidden", "표시 안 함"), "분모가 최소 표본보다 적은 달은 비워 둬요")}</p>` : "";
  return `<svg class="dchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(m.name)} 월별 추이">${base}${marks}${labels}${xs}</svg>${note}`;
}

function trendBox(id) {
  const m = S.byId[id];
  if (!m) return missingTile(id, "tcard");
  const s = S.series[id];
  const probs = problems(m);
  let body, now = "";
  if (!s) body = `<p class="c-wait">${esc(dText("wait", "계산 중…"))}</p>`;
  else if (s.error) body = `<p class="c-wait">${twoLine(dText("error", "계산 못 함"), s.error)}</p>`;
  else {
    // 오른쪽 위: 1월부터 기준월까지 누적액 (기준월 값은 그래프 위 글자로 이미 보인다). 라벨은 dashboard.json 의 titles.trend_total
    const upto = MONTHS.slice(0, MONTHS.indexOf(S.month) + 1).map(mo => monthState(s, mo));
    const vals = upto.filter(x => x.kind === "value" && x.v != null).map(x => x.v);
    if (vals.length) {
      const tot = vals.reduce((a, b) => a + b, 0), x = dispNum(tot, id, m), t = S.dash.titles || {};
      const partial = vals.length < upto.length ? `&#10;${esc(t.trend_total_partial || "")}` : "";
      now = `<span class="t-now">${esc(tyFill(t.trend_total ?? "누적", null, null))} <b class="num" title="${esc(exactOf(tot, m))}${partial}">${esc(x.n)}${esc(x.unit)}</b></span>`;
    }
    body = trendChart(m, s, id);
  }
  return `<div class="tcard">
    ${cardHead(id, m, now)}
    ${body}
    ${probs.length ? `<span class="pill warn">정의 미완성 ${probs.length}</span>` : ""}
  </div>`;
}

function renderDashboard() {
  const d = S.dash;
  if (!d) return;
  const t = d.titles || {}, title = (k, fb) => tyFill(t[k] ?? fb, null, null);
  $("#dashboard").innerHTML = `${d.error ? `<div class="alert">${esc(d.error)}</div>` : ""}
    <div class="d-title"><h2>${esc(title("kpis", "{month} 핵심 숫자"))}</h2>${t.kpis_sub ? `<p>${esc(title("kpis_sub"))}</p>` : ""}</div>
    <div class="kcards">${d.kpis.map(kpiTile).join("") || `<p class="small muted">dashboard.json의 kpis가 비어 있습니다.</p>`}</div>
    ${d.spotlight ? `<div class="spot-wrap">${spotHtml()}</div>` : ""}
    <div class="d-title"><h2>${esc(title("trends", "월별 추이"))}</h2>${t.trends_sub ? `<p>${esc(title("trends_sub"))}</p>` : ""}</div>
    <div class="tcards">${d.trends.map(trendBox).join("") || `<p class="small muted">dashboard.json의 trends가 비어 있습니다.</p>`}</div>`;
}

// ── 메뉴 탭 ──────────────────────────────────────────
// 무엇을 셀지는 menu.json 의 SQL에만 있다. 여기서는 결과 표를 그대로 그린다(읽기 전용 검사는 정의서와 같다).
async function loadMenu() {
  try { S.menu = await (await fetch("menu.json")).json(); }
  catch (err) { S.menu = { error: `menu.json을 읽지 못했다: ${err.message}` }; }
}

async function queryRows(sql, m) {
  const safe = readOnly(fill(sql, m));
  if (!safe) throw new Error("읽기(SELECT · WITH)만 실행합니다. 한 문장만, 바꾸는 명령 없이.");
  await ensureTables(safe);
  const t = await S.conn.query(safe);
  const cols = t.schema.fields.map(f => f.name);
  const rows = t.toArray().map(r => Object.fromEntries(cols.map(c => {
    const v = r[c];
    return [c, v == null ? null : typeof v === "string" ? v : Number(v)];
  })));
  return { cols, rows };
}

// 메뉴 탭은 menu.json 이 정한 역할(columns: name · category · qty · sales · cost · margin · rate …)로 결과를 읽는다.
// 분류 칩 · 배지 기준(원가율 30% · 40%) · 요약 카드 문구 · 장부 대조 문구는 모두 menu.json 에 있다.
// 기준월마다 한 번 계산해 S.menuData 에 두고, 분류 칩을 누를 때는 다시 계산하지 않고 그리기만 한다.
async function renderMenu() {
  const box = $("#menu"), c = S.menu;
  if (!box || !c) return;
  if (c.error) { box.innerHTML = `<div class="alert">${esc(c.error)}</div>`; return; }
  const T = (k, fb) => c.texts?.[k] ?? fb;
  if (!S.conn) { box.innerHTML = `<p class="c-wait">${esc(T("loading", "계산 중…"))}</p>`; return; }
  const month = S.month;
  box.dataset.month = month;
  if (S.menuData?.month !== month) {
    box.innerHTML = `<p class="c-wait">${esc(T("loading", "계산 중…"))}</p>`;
    try {
      const tb = await queryRows(c.sql, month);
      const rc = c.reconcile ? await queryRows(c.reconcile.sql, month) : null;
      if (box.dataset.month !== month) return;                     // 그 사이 기준월이 바뀌었으면 버린다
      S.menuData = { month, rows: tb.rows, recon: rc?.rows[0] || null };
    } catch (err) {
      if (box.dataset.month === month) box.innerHTML = `<div class="alert">${twoLine("계산하지 못했어요", err.message)}</div>`;
      return;
    }
  }
  drawMenu();
}

function drawMenu() {
  const box = $("#menu"), c = S.menu, data = S.menuData;
  if (!box || !c || !data) return;
  const T = (k, fb) => c.texts?.[k] ?? fb, col = c.columns || {};
  const get = (r, role) => r[col[role]];
  const cats = c.categories || [];
  const allName = cats[0]?.name;
  S.menuCat ??= allName;
  const rows = data.rows.filter(r => !S.menuCat || S.menuCat === allName || get(r, "category") === S.menuCat);
  const div = c.money?.divisor || 1, unit = c.money?.unit ?? "원";
  const money = v => v == null ? "—" : `${Math.round(v / div).toLocaleString("ko-KR")}${unit}`;
  const exact = v => v == null ? "" : `${Math.round(v).toLocaleString("ko-KR")}원`;
  const qty = v => `${Math.round(v ?? 0).toLocaleString("ko-KR")}${T("qty_unit", "")}`;
  const pct = v => v == null ? "—" : `${Number(v).toFixed(1)}%`;
  const tpl = (t, vars) => Object.entries(vars).reduce((a, [k, v]) => a.replaceAll(`{${k}}`, v ?? ""), String(t || ""));
  const badgeOf = rate => (c.badges || []).find(b => (b.below != null && rate < b.below) || (b.atleast != null && rate >= b.atleast));
  const sum = role => rows.reduce((a, r) => a + (get(r, role) ?? 0), 0);

  // 분류 칩
  const chips = cats.map(k => {
    const n = k.name === allName ? data.rows.length : data.rows.filter(r => get(r, "category") === k.name).length;
    const on = S.menuCat === k.name;
    return `<button type="button" class="fchip${on ? " on" : ""}" data-cat="${esc(k.name)}" aria-pressed="${on}"${n ? "" : " disabled"}>${esc(k.icon || "")} ${esc(k.name)} <small>${n}</small></button>`;
  }).join("");

  // 요약 카드
  const byOrder = [...rows].sort((a, b) => (get(b, "sales") ?? 0) - (get(a, "sales") ?? 0));
  const show = (role, v) => role === "qty" ? qty(v) : role === "rate" ? pct(v) : money(v);
  const cards = (c.summary || []).map(sc => {
    let text = "", sub = "", tip = "";
    if (sc.pick === "max") {
      const top = rows.reduce((best, r) => best == null || (get(r, sc.by) ?? -Infinity) > (get(best, sc.by) ?? -Infinity) ? r : best, null);
      if (top) {
        const vars = { name: get(top, "name"), value: show(sc.by, get(top, sc.by)) };
        text = tpl(sc.text, vars); sub = tpl(sc.sub, vars);
        tip = sc.by === "qty" || sc.by === "rate" ? "" : exact(get(top, sc.by));
      }
    } else if (sc.pick === "count") {
      const limit = sc.below ?? sc.atleast;
      const hit = byOrder.filter(r => { const v = get(r, sc.by); return v != null && (sc.below != null ? v < sc.below : v >= sc.atleast); });
      const names = hit.slice(0, 3).map(r => get(r, "name")).join(" · ") + (hit.length > 3 ? ` ${tpl(T("names_more", "+{n}"), { n: hit.length - 3 })}` : "");
      text = tpl(sc.text, { count: hit.length });
      sub = tpl(hit.length ? sc.sub : (sc.none || sc.sub), { limit, names, count: hit.length });
      tip = hit.map(r => `${get(r, "name")} ${pct(get(r, sc.by))}`).join("\n");
    }
    return `<div class="mscard"><div class="c-head"><span class="c-ico" aria-hidden="true">${esc(sc.icon || "")}</span><b class="c-name">${esc(sc.title)}</b></div>
      <p class="ms-val"${tip ? ` title="${esc(tip)}"` : ""}>${esc(text || "—")}</p><p class="ms-sub">${esc(sub)}</p></div>`;
  }).join("");

  // 메뉴 목록: 데스크톱은 표처럼, 휴대폰은 한 메뉴씩 쌓인다
  const max = Math.max(...rows.map(r => get(r, "sales") ?? 0), 1);
  const head = `<div class="ml-row ml-head" aria-hidden="true"><span>${esc(col.name)}</span><span class="r">${esc(col.qty)}</span><span class="r">${esc(col.sales)}</span><span class="r">${esc(col.cost)}</span><span>${esc(col.rate)}</span><span class="r">${esc(col.margin)}</span><span>${esc(T("bar", ""))}</span></div>`;
  const cell = (cls, key, inner, title = "") => `<span class="${cls} num" data-k="${esc(key)}"${title ? ` title="${esc(title)}"` : ""}>${inner}</span>`;
  const line = r => {
    const rate = get(r, "rate"), b = badgeOf(rate);
    const sub = tpl(T("cost_sub", ""), { unit_cost: Math.round(get(r, "unit_cost") ?? 0).toLocaleString("ko-KR"), recipe: Math.round(get(r, "recipe") ?? 0).toLocaleString("ko-KR") });
    return `<div class="ml-row">
      <span class="ml-name"><b>${esc(get(r, "name"))}</b><small>${esc(get(r, "category"))}</small></span>
      ${cell("ml-qty r", col.qty, esc(qty(get(r, "qty"))))}
      ${cell("ml-sales r", col.sales, `<b>${esc(money(get(r, "sales")))}</b>`, exact(get(r, "sales")))}
      ${cell("ml-cost r", col.cost, `${esc(money(get(r, "cost")))}<small>${esc(sub)}</small>`, exact(get(r, "cost")))}
      ${cell("ml-rate", col.rate, `${esc(pct(rate))}${b ? `<em class="mb ${esc(b.tone || "")}">${esc(b.label)}</em>` : ""}`)}
      ${cell("ml-margin r", col.margin, esc(money(get(r, "margin"))), exact(get(r, "margin")))}
      <span class="ml-bar"><span class="mbar"><i class="v" style="width:${((get(r, "sales") ?? 0) / max * 100).toFixed(1)}%"></i><i class="o" style="width:${((get(r, "cost") ?? 0) / max * 100).toFixed(1)}%"></i></span></span>
    </div>`;
  };
  const totSales = sum("sales"), totCost = sum("cost"), totQty = sum("qty");
  const total = rows.length ? `<div class="ml-row ml-total">
      <span class="ml-name"><b>${esc(T("total", "합계"))}</b><small>메뉴 ${rows.length}개</small></span>
      ${cell("ml-qty r", col.qty, esc(qty(totQty)))}
      ${cell("ml-sales r", col.sales, `<b>${esc(money(totSales))}</b>`, exact(totSales))}
      ${cell("ml-cost r", col.cost, esc(money(totCost)), exact(totCost))}
      ${cell("ml-rate", col.rate, esc(pct(totSales ? totCost / totSales * 100 : null)))}
      ${cell("ml-margin r", col.margin, esc(money(totSales - totCost)), exact(totSales - totCost))}
      <span class="ml-bar"></span>
    </div>` : "";
  const list = rows.length ? `<div class="mlist">${head}${byOrder.map(line).join("")}${total}</div>` : `<p class="c-wait">${esc(T("empty", "메뉴가 없어요"))}</p>`;

  // 장부 대조: 한 줄 요약, 누르면 상세
  let recon = "";
  const rc = c.reconcile, rr = data.recon;
  if (rc && rr) {
    const pairs = (rc.pairs || []).map(p => ({ ...p, m: rr[p.menu], b: rr[p.book], d: (rr[p.menu] ?? 0) - (rr[p.book] ?? 0) }));
    const bad = pairs.filter(p => Math.round(p.d) !== 0);
    const items = bad.map(p => tpl(rc.item_text, { label: p.label, diff: `${p.d > 0 ? "+" : "−"}${money(Math.abs(p.d))}` })).join(" · ");
    const title = bad.length ? tpl(rc.diff_text, { items }) : rc.ok_text;
    recon = `<details class="recon-line${bad.length ? " bad" : ""}"><summary><span>${esc(title)}</span><small>${esc(rc.hint || "")}</small></summary>
      <div class="rl-body">${pairs.map(p => `<div class="rl-row">${twoLine(p.label, `${p.menu} ${exact(p.m)} · ${p.book} ${exact(p.b)}`)}<b class="num ${Math.round(p.d) ? "bad" : "ok"}">${Math.round(p.d) ? `${p.d > 0 ? "+" : "−"}${exact(Math.abs(p.d))}` : "일치"}</b></div>`).join("")}
      <p class="small muted">${esc(rc.note || "")}</p></div></details>`;
  }

  box.innerHTML = `<div class="d-title"><h2>${esc(tyFill(c.title || "", null, null))}</h2>${c.note ? `<p>${esc(c.note)}</p>` : ""}</div>
    <div class="fchips" role="group" aria-label="분류">${chips}</div>
    <div class="mscards">${cards}</div>
    ${list}
    ${recon}
    <details class="dev"><summary>${esc(T("dev", "개발자 보기"))}</summary>
      <p class="label">메뉴별 표 SQL</p><pre>${esc(fill(c.sql, data.month))}</pre>
      ${rc ? `<p class="label">장부 대조 SQL</p><pre>${esc(fill(rc.sql, data.month))}</pre>` : ""}
    </details>`;
}

// ── 타이쿤 배너 ──────────────────────────────────────
// 띄울 지표 id · 문구 · 메뉴 비중 SQL은 tycoon.json 에만 있다. 여기서는 값을 채워 그림 쪽(tycoon.js)에 넘긴다.
async function loadTycoon() {
  try {                                     // 배너가 실패해도 지표 화면은 그대로 돈다
    S.tyCfg = await (await fetch("tycoon.json")).json();
    S.ty = createTycoon($("#ty-canvas"), $("#ty-bubble"), $("#ty-cap"), S.tyCfg);
    S.ty.setDrinks(S.tyCfg.fallback_drinks || []);
    S.ty.setLines(S.tyCfg.loading_lines || []);
    tyCaption();
  } catch (err) { console.warn("타이쿤 배너를 띄우지 못했다", err); S.ty = null; }
}
// 문구의 {자리}를 채운다: {month} 2025-12 · {mon} 12월 · {value} · {value_short} · {diff_short}(지난달과 차이, 부호 없이) · {unit} · {name}
function tyFill(tpl, m, v, diff) {
  return String(tpl || "").replaceAll("{month}", S.month).replaceAll("{mon}", `${Number(S.month.slice(5))}월`)
    .replaceAll("{value_short}", m ? axisFmt(v, m) : "").replaceAll("{value}", m ? fmt(v, m) : "")
    .replaceAll("{diff_short}", m && diff != null ? axisFmt(Math.abs(diff), m) : "")
    .replaceAll("{unit}", m ? unitOf(m) : "").replaceAll("{name}", m ? m.name : "");
}
// 배너 왼쪽 위 안내: 기준월 값을 비교 기준과 견줘, 변화율이 들어가는 구간(tiers)의 문구를 고른다.
// 비교 기준은 tycoon.json 의 caption.compare — "prev"(전월) 또는 base_month(고정된 달). 문구에 {pct} 가 있으면 변화율을 넣는다.
function tyCaption() {
  if (!S.ty) return;
  const c = S.tyCfg.caption;
  if (!c || typeof c === "string") { S.ty.setCaption(tyFill(c, null, null)); return; }
  const months = S.series[c.metric]?.months || {};
  const i = MONTHS.indexOf(S.month);
  const baseMonth = c.compare === "prev" ? MONTHS[i - 1] : c.base_month;
  const v = months[S.month]?.value;
  let text;
  if (!S.byId[c.metric] || v == null) text = c.loading;
  else if (!baseMonth || S.month === baseMonth) text = c.first;      // 비교할 달이 없다
  else {
    const base = months[baseMonth]?.value;
    if (base == null || base === 0) text = c.first;
    else {
      const pct = (v - base) / Math.abs(base) * 100;
      text = ((c.tiers || []).find(t => pct >= t.min)?.text ?? "").replaceAll("{pct}", `${Math.abs(Math.round(pct))}%`);
    }
  }
  const baseLabel = baseMonth ? `${Number(String(baseMonth).slice(5))}월` : "";
  S.ty.setCaption(tyFill(String(text || "").replaceAll("{base_mon}", baseLabel), null, null));
}
function updateTycoonLines() {
  if (!S.ty) return;
  const i = MONTHS.indexOf(S.month);
  const lines = (S.tyCfg.speech || []).map(sp => {
    const m = S.byId[sp.metric], months = S.series[sp.metric]?.months || {};
    const v = months[S.month]?.value, prev = i > 0 ? months[MONTHS[i - 1]]?.value : null;
    if (!m || v == null) return null;
    const diff = prev == null ? null : v - prev;
    // 지난달보다 올랐는지 · 내렸는지에 따라 한마디를 고른다 (비교할 달이 없으면 first)
    const dir = diff == null ? "first" : Math.round(diff) > 0 ? "up" : Math.round(diff) < 0 ? "down" : "same";
    return { label: tyFill(sp.label, m, v, diff), value: tyFill(sp.value, m, v, diff), quip: tyFill(sp[dir] ?? sp.same ?? "", m, v, diff), dir };
  }).filter(Boolean);
  S.ty.setLines(lines.length ? lines : (S.tyCfg.loading_lines || []));
  tyCaption();
}
async function updateTycoonDrinks() {
  if (!S.ty || !S.conn || !S.tyCfg.drinks_sql) return;
  try { const { rows } = await queryRows(S.tyCfg.drinks_sql, S.month); if (rows.length) S.ty.setDrinks(rows); }
  catch (err) { console.warn("타이쿤 메뉴 비중을 읽지 못했다", err); }
}

// ── 시작 ─────────────────────────────────────────────
document.querySelectorAll(".tabs button").forEach(b => b.addEventListener("click", () => {
  document.querySelectorAll(".tabs button").forEach(x => x.setAttribute("aria-selected", String(x === b)));
  for (const t of ["dashboard", "cards", "menu", "lineage"]) $(`#tab-${t}`).hidden = b.dataset.tab !== t;
}));
$("#month").innerHTML = MONTHS.map(m => `<option value="${m}"${m === S.month ? " selected" : ""}>${m}</option>`).join("");
// 기준월 바꾸기: 선택 상자와 «◀ 12월 ▶» 버튼이 같은 길로 간다
function syncMonthNav() {
  const i = MONTHS.indexOf(S.month);
  $("#month").value = S.month;
  $("#m-label").textContent = monLabel();
  $("#m-prev").disabled = i <= 0;
  $("#m-next").disabled = i >= MONTHS.length - 1;
}
async function setMonth(mo) {
  if (!MONTHS.includes(mo)) return;
  S.month = mo; syncMonthNav();
  renderCards(); renderDashboard(); tyCaption(); updateTycoonLines();
  await renderMenu(); await updateTycoonDrinks(); await loadSpotlight();
}
$("#month").addEventListener("change", e => setMonth(e.target.value));
$("#m-prev").addEventListener("click", () => setMonth(MONTHS[MONTHS.indexOf(S.month) - 1]));
$("#m-next").addEventListener("click", () => setMonth(MONTHS[MONTHS.indexOf(S.month) + 1]));
syncMonthNav();
// 조건 칩: 누르면 이유를 펼치고, 다시 누르면 접는다(마우스를 올려도 보인다)
// 메뉴 분류 칩: 다시 계산하지 않고 고른 분류만 다시 그린다
$("#menu").addEventListener("click", e => {
  const b = e.target.closest(".fchip");
  if (b && !b.disabled) {
    S.menuCat = b.dataset.cat; drawMenu();
    // 칩 줄이 옆으로 넘어가는 휴대폰 폭에서도 고른 칩이 보이게 칩 줄만 옆으로 넘긴다(페이지는 움직이지 않음)
    const on = $("#menu .fchip.on"), row = on?.parentElement;
    if (on && row) row.scrollLeft = on.offsetLeft - row.offsetLeft - 12;
  }
});
$("#cards").addEventListener("click", e => {
  const c = e.target.closest(".rchip");
  if (c) c.classList.toggle("on");
});

(async () => {
  try {
    await loadTycoon();                      // 엔진을 받는 동안에도 배너는 움직인다
    S.schema = await (await fetch("schema.json")).json();
    await loadMetrics();
    await loadDashboard();
    await loadMenu();
    renderCards();
    renderDashboard();
    $("#engine").textContent = "데이터 엔진 준비 중…";
    await startEngine();
    // 대시보드에 놓인 지표부터 계산한다 (회의에서 먼저 여는 화면이므로). 계산 자체는 카드와 같은 seriesOf.
    const first = [...S.dash.kpis, ...S.dash.trends].filter(id => S.byId[id]);
    const order = [...new Set([...first, ...S.metrics.map(m => m.id)])];
    let done = 0;
    for (const id of order) {
      $("#engine").textContent = `계산 중 · ${S.byId[id].name} (${++done}/${order.length})`;
      await seriesOf(id);
      renderCards();
      renderDashboard();
      updateTycoonLines();
    }
    renderLineage();
    await renderMenu();
    await updateTycoonDrinks();
    await loadSpotlight();
    $("#engine").textContent = `준비됨 · 지표 ${S.metrics.length}개 · 불러온 테이블 ${S.loaded.size}개`;
    $("#engine").classList.add("ready");
    document.body.dataset.ready = "1";
  } catch (err) {
    $("#engine").textContent = `시작하지 못했습니다: ${err.message}`;
    document.body.dataset.ready = "error";
  }
})();
