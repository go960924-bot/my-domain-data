/* 도트 타이쿤 배너 — 그림과 움직임만 담당한다.
 *
 * 무엇을 팔지(메뉴 비중) · 점장이 무엇을 말할지(지표 문구)는 app.js 가 tycoon.json 과 데이터로 만들어 넘겨준다.
 * 이 파일에는 지표 이름도, 계산도 없다.
 *
 * 장면: 손님이 들어와 주문 → 알바생 3명이 음료를 만든다(진행 바) → 완성된 컵이 카운터 끝으로 → 점장이 클립보드에 기록하고 말한다.
 * 화면은 320×84 도트로 그리고 CSS(image-rendering: pixelated)로 키운다. 외부 이미지는 쓰지 않는다.
 */
const W = 320, H = 84;
const P = {
  wall: "#F6EBD8", wallLine: "#EFDFC6", wains: "#E3C7A0", wainsLine: "#D5B486",
  floorA: "#EAD8BC", floorB: "#DEC7A4",
  counter: "#6B4226", counterDark: "#55331C", top: "#C9782F", topHi: "#E39C55",
  back: "#B9875A", backTop: "#D9A86F",
  mint: "#3FB59A", mintDark: "#2C8A73", mintSoft: "#CFEDE3",
  board: "#3A2519", cream: "#FFF7EA", ink: "#2E1E16",
  steel: "#B5B1AA", steelDark: "#77726B",
  paper: "#FFFDF5", clip: "#B98A5A",
  shadow: "rgba(46,30,22,0.16)",
  skins: ["#F2C9A0", "#E3B087", "#C98E63", "#F5D3B3"],
  hairs: ["#2E1E16", "#5A3825", "#8A5A35", "#1F1A17", "#B06B3A"],
  shirts: ["#E46F5B", "#5B8BD9", "#F2B84B", "#8C6BC9", "#4FA3A5", "#D9708F", "#7DAF5B"],
  pants: ["#3B3F52", "#5A4636", "#2F4A5F"],
};

const STAFF_X = [148, 182, 216];
const REGISTER_X = 98;
const PASS_X = 262;
const MANAGER_X = 296;
const DOOR_X = 16;      // 손님은 이 문으로 들어오고 나간다
const PICKUP_X = 252;   // 주문한 손님이 음료를 기다리는 자리(픽업대 앞)

// 평소에는 Math.random, 정지 화면을 그릴 때는 고정 시드 — 같은 데이터면 늘 같은 장면이 나온다.
let R = Math.random;
const seeded = s => () => (s = (s * 16807) % 2147483647) / 2147483647;
const rnd = (a, b) => a + R() * (b - a);
const pick = arr => arr[(R() * arr.length) | 0];

export function createTycoon(canvas, bubble, caption, cfg = {}) {
  const ctx = canvas.getContext("2d");
  canvas.width = W; canvas.height = H;
  ctx.imageSmoothingEnabled = false;

  let drinks = [], weights = [], total = 0;
  let lines = [], lineIdx = 0;
  const S = {
    t: 0, spawn: 0.3, customers: [], orders: [],
    staff: STAFF_X.map(x => ({ x, job: null, look: { hair: pick(P.hairs), skin: pick(P.skins) } })),
    cups: [], mgr: { busy: 0, tally: 0 },
  };

  // ── 데이터에서 받은 것 ─────────────────────────────
  function lookOf(d) {
    const name = String(d.name || "");
    const hit = (cfg.colors || []).find(([k]) => name.includes(k));
    const color = hit ? hit[1] : "#8A5A35";
    const kind = d.category === "디저트" ? "food" : d.temperature === "HOT" ? "hot" : "iced";
    return { kind, color, name };
  }
  function chooseDrink() {
    if (!total) return { kind: "iced", color: "#4A2A18", name: "", dur: 2 };
    let r = R() * total;
    for (let i = 0; i < drinks.length; i++) { r -= weights[i]; if (r <= 0) return drinks[i]; }
    return drinks[drinks.length - 1];
  }
  function setDrinks(list) {
    const ms = cfg.make_seconds || {};
    drinks = (list || []).filter(d => Number(d.qty) > 0).map(d => ({ ...lookOf(d), dur: ms[d.category] ?? ms.default ?? 2 }));
    weights = (list || []).filter(d => Number(d.qty) > 0).map(d => Number(d.qty));
    total = weights.reduce((a, b) => a + b, 0);
    if (still()) drawStatic();
  }
  function setLines(next) {
    const changed = JSON.stringify(next) !== JSON.stringify(lines);
    lines = next || [];
    if (changed) { lineIdx = 0; say(lines[0] || ""); }
    if (still()) drawStatic();
  }
  function setCaption(text) { if (caption) caption.textContent = text; }
  // 말풍선: 무엇을 쟀는지(label) · 값(value) · 한마디(quip). 글은 받은 그대로 넣는다(textContent).
  function say(item) {
    if (!bubble) return;
    const it = typeof item === "string" ? { value: item } : (item || {});
    bubble.replaceChildren();
    const add = (cls, text, tag = "span") => {
      if (!text) return;
      const e = document.createElement(tag); e.className = cls; e.textContent = text; bubble.append(e);
    };
    add("ty-label", it.label);
    add("ty-value", it.value, "b");
    add("ty-quip", it.quip);
    bubble.dataset.dir = it.dir || "";
    bubble.hidden = !(it.value || it.quip);
    bubble.classList.remove("pop"); void bubble.offsetWidth; bubble.classList.add("pop");
  }

  // ── 그리기 도구 ───────────────────────────────────
  const px = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), w, h); };

  function background(doorOpen) {
    px(0, 0, W, 46, P.wall);
    for (let x = 4; x < W; x += 12) px(x, 0, 1, 36, P.wallLine);
    px(0, 36, W, 10, P.wains); px(0, 36, W, 1, P.wainsLine);
    for (let x = 0; x < W; x += 10) px(x, 37, 1, 9, P.wainsLine);
    // 바닥
    for (let y = 46; y < H; y += 5) for (let x = 0; x < W; x += 10) px(x + ((y / 5) % 2 ? 5 : 0), y, 10, 5, ((x / 10 + y / 5) | 0) % 2 ? P.floorA : P.floorB);
    // 문
    px(6, 12, 20, 52, P.counterDark);
    if (doorOpen) { px(8, 14, 16, 48, "#4A3426"); px(8, 14, 4, 48, P.mintSoft); px(8, 36, 4, 1, P.counterDark); }   // 손님이 드나들 때 문이 열린다
    else { px(8, 14, 16, 48, P.mintSoft); px(8, 36, 16, 1, P.counterDark); px(21, 38, 2, 4, P.top); }
    // 메뉴판
    px(122, 5, 116, 22, P.board); px(122, 5, 116, 1, P.top);
    for (let c = 0; c < 3; c++) for (let r = 0; r < 4; r++) {
      const bx = 127 + c * 38, by = 9 + r * 4;
      px(bx, by, 18 + ((c + r) % 3) * 3, 1, P.cream); px(bx + 30, by, 3, 1, P.mint);
    }
    // 조명
    for (const lx of [100, 258]) { px(lx, 0, 1, 6, P.counterDark); px(lx - 3, 6, 7, 3, P.top); px(lx - 2, 9, 5, 1, "#FFE7B8"); }
    // 뒤 작업대 + 커피 머신
    px(120, 40, 152, 6, P.back); px(120, 40, 152, 1, P.backTop);
    px(236, 28, 18, 12, P.steel); px(236, 28, 18, 2, P.steelDark); px(240, 33, 2, 4, P.ink); px(248, 33, 2, 4, P.ink);
    px(126, 34, 4, 6, P.cream); px(131, 35, 4, 5, P.cream); // 컵 더미
    // 화분
    px(304, 30, 8, 10, P.mintDark); px(302, 32, 4, 4, P.mint); px(310, 28, 4, 5, P.mint); px(303, 40, 10, 6, P.top);
  }

  function frontCounter() {
    px(108, 50, 164, 2, P.topHi); px(108, 52, 164, 2, P.top);
    px(108, 54, 164, 13, P.counter); px(108, 59, 164, 1, P.mint);
    for (let x = 128; x < 272; x += 24) px(x, 54, 1, 13, P.counterDark);
    px(108, 66, 164, 1, P.counterDark);
    // 계산대(POS)
    px(110, 43, 10, 7, P.ink); px(111, 44, 8, 4, P.mint); px(113, 50, 4, 1, P.ink);
    // 픽업대
    px(246, 48, 24, 2, P.cream);
  }

  // face: 1 이면 오른쪽, -1 이면 왼쪽을 본다(그림을 좌우로 뒤집는다). 걷는 방향을 보고 걷게 한다.
  function person(x, footY, look, phase, role, face = 1) {
    if (face < 0) {
      ctx.save(); ctx.translate(2 * Math.round(x), 0); ctx.scale(-1, 1);
      person(Math.round(x), footY, look, phase, role, 1);
      ctx.restore();
      return;
    }
    const l = Math.round(x) - 4;
    px(l, footY, 8, 1, P.shadow);
    // 다리
    const step = phase == null ? 0 : (Math.floor(phase * 6) % 2);
    px(l + 1, footY - 5, 2, 5 - step, look.pants); px(l + 5, footY - 5, 2, 4 + step, look.pants);
    // 몸통 · 팔
    px(l, footY - 12, 8, 7, look.shirt);
    px(l - 1, footY - 11, 1, 5, look.shirt); px(l + 8, footY - 11, 1, 5, look.shirt);
    px(l - 1, footY - 6, 1, 1, look.skin); px(l + 8, footY - 6, 1, 1, look.skin);
    if (role === "staff") { px(l + 1, footY - 11, 6, 6, P.mint); px(l + 3, footY - 12, 2, 1, P.mint); }
    if (role === "mgr") { px(l + 2, footY - 12, 4, 7, P.counter); px(l + 3, footY - 12, 2, 2, P.cream); px(l + 1, footY - 10, 1, 1, P.mint); }
    // 머리
    px(l + 1, footY - 19, 6, 7, look.skin);
    px(l + 1, footY - 19, 6, 2, look.hair); px(l + 1, footY - 17, 1, 2, look.hair);
    px(l + 3, footY - 16, 1, 1, P.ink); px(l + 5, footY - 16, 1, 1, P.ink);
    if (role === "staff") { px(l, footY - 20, 8, 2, P.top); px(l + 6, footY - 19, 3, 1, P.top); }
  }

  function cup(x, baseY, d, t) {
    const l = Math.round(x) - 2;
    if (d.kind === "food") {
      px(l - 1, baseY - 1, 7, 1, P.paper);
      px(l, baseY - 4, 5, 3, d.color); px(l + 1, baseY - 5, 3, 1, d.color);
      return;
    }
    if (d.kind === "hot") {
      px(l, baseY - 7, 5, 7, P.paper); px(l, baseY - 5, 5, 2, P.top); px(l - 1, baseY - 8, 7, 1, P.counter);
      if (t != null) { const s = Math.floor(t * 4) % 3; px(l + 1 + s % 2, baseY - 10 - s, 1, 1, "#E9DCCB"); px(l + 3 - s % 2, baseY - 11 + s % 2, 1, 1, "#E9DCCB"); }
      return;
    }
    px(l, baseY - 7, 5, 7, "#E3F2F2"); px(l + 1, baseY - 5, 3, 5, d.color);
    px(l + 1, baseY - 6, 1, 1, "#FFFFFF"); px(l + 3, baseY - 4, 1, 1, "#FFFFFF");
    px(l + 3, baseY - 10, 1, 4, P.mint);
  }

  function orderBubble(x, y, d) {
    const l = Math.round(x) - 6;
    px(l, y, 13, 11, P.ink); px(l + 1, y + 1, 11, 9, P.paper); px(l + 5, y + 11, 3, 1, P.ink); px(l + 6, y + 12, 1, 1, P.ink);
    cup(l + 6.5, y + 9, d, null);
  }

  function progress(x, p, done) {
    const l = Math.round(x) - 9;
    px(l, 29, 18, 4, P.ink); px(l + 1, 30, 16, 2, P.cream);
    px(l + 1, 30, Math.max(0, Math.round(16 * Math.min(1, p))), 2, done ? P.mint : P.top);
  }

  function clipboard(x, footY, writing, t, tally) {
    const l = Math.round(x) + 5;
    px(l, footY - 14, 7, 9, P.clip); px(l + 1, footY - 13, 5, 7, P.paper); px(l + 2, footY - 15, 3, 2, P.steelDark);
    const marks = tally % 12;
    for (let i = 0; i < marks; i++) px(l + 1 + (i % 4) + (i % 4 > 1 ? 1 : 0), footY - 12 + Math.floor(i / 4) * 2, 1, 1, P.ink);
    if (writing) { const o = Math.floor(t * 10) % 2; px(l + 3 + o, footY - 9, 1, 4, P.counter); px(l + 3 + o, footY - 10, 1, 1, P.top); }
  }

  // ── 장면 갱신 ─────────────────────────────────────
  function newCustomer() {
    return { x: DOOR_X, state: "in", drink: chooseDrink(), wait: 0, moving: true, cup: null,
      look: { skin: pick(P.skins), hair: pick(P.hairs), shirt: pick(P.shirts), pants: pick(P.pants) }, phase: R() };
  }

  // 손님 한 명의 흐름: 문으로 들어옴(in) → 계산대에서 주문(order) → 픽업대 앞에서 기다림(wait)
  //   → 점장이 기록을 마친 자기 컵을 받아 문으로 나감(take) → 문에 닿으면 사라진다.
  const walk = (c, target, speed, dt) => {
    const d = target - c.x;
    c.moving = Math.abs(d) > 0.2;
    if (c.moving) { c.face = Math.sign(d); c.x += Math.sign(d) * Math.min(Math.abs(d), speed * dt); c.phase += dt; }
    return !c.moving;
  };

  function update(dt) {
    S.t += dt;
    // 손님 들어오기 (줄이 짧고 가게가 붐비지 않을 때만)
    S.spawn -= dt;
    const queue = S.customers.filter(c => c.state === "in" || c.state === "order");
    if (S.spawn <= 0 && queue.length < 3 && S.customers.length < 7) { S.customers.push(newCustomer()); S.spawn = rnd(1.4, 2.8); }
    queue.forEach((c, i) => {
      if (c.state === "in") {
        if (walk(c, REGISTER_X - i * 14, 26, dt) && i === 0) { c.state = "order"; c.wait = 0.9; }
      } else {
        c.moving = false;
        if (S.orders.length < 5) c.wait -= dt;
        if (c.wait <= 0) { S.orders.push({ d: c.drink, c }); c.state = "wait"; }
      }
    });
    S.customers.filter(c => c.state === "wait").forEach((c, i) => walk(c, PICKUP_X - i * 12, 30, dt));
    for (const c of S.customers) if (c.state === "take") walk(c, DOOR_X, 32, dt);
    S.customers = S.customers.filter(c => !(c.state === "take" && c.x <= DOOR_X + 0.5));
    // 알바생: 주문을 하나씩 맡아 만든다
    for (const s of S.staff) {
      if (!s.job && S.orders.length) { const o = S.orders.shift(); s.job = { d: o.d, c: o.c, t: 0, dur: o.d.dur * rnd(0.85, 1.15) }; }
      if (s.job) {
        s.job.t += dt;
        if (s.job.t >= s.job.dur + 0.25) { S.cups.push({ d: s.job.d, c: s.job.c, x: s.x }); s.job = null; }
      }
    }
    // 완성된 컵은 픽업대로
    S.cups.forEach((c, i) => { const target = PASS_X - i * 7; if (c.x < target) c.x = Math.min(target, c.x + 70 * dt); });
    // 점장: 픽업대의 컵을 보고 기록한 뒤 주문한 손님에게 건넨다
    if (S.mgr.busy > 0) {
      S.mgr.busy -= dt;
      if (S.mgr.busy <= 0) {
        const done = S.cups.shift();
        if (done && done.c) { done.c.state = "take"; done.c.cup = done.d; }
        S.mgr.tally = (S.mgr.tally + 1) % 12;   // 클립보드 체크 표시용. 12칸이 차면 새 장으로 넘겨 숫자가 쌓이지 않는다
        if (lines.length) { lineIdx = (lineIdx + 1) % lines.length; say(lines[lineIdx]); }
      }
    } else if (S.cups.length && S.cups[0].x >= PASS_X - 0.5) {
      S.mgr.busy = 1.1;
    }
  }

  function draw() {
    background(S.customers.some(c => c.x < DOOR_X + 10));
    for (const s of S.staff) {
      person(s.x, 58, { ...s.look, shirt: "#FFF7EA", pants: P.pants[0] }, null, "staff");
      if (s.job) progress(s.x, s.job.t / s.job.dur, s.job.t >= s.job.dur);
    }
    frontCounter();
    for (const s of S.staff) if (s.job) cup(s.x, 50, s.job.d, s.job.t >= s.job.dur ? S.t : null);
    for (const c of S.cups) cup(c.x, 50, c.d, S.t);
    for (const c of S.customers) {
      // 서 있을 때는 카운터 쪽(오른쪽)을, 걸을 때는 가는 쪽을 본다
      person(c.x, 76, c.look, c.moving ? c.phase : null, "guest", c.moving ? (c.face || 1) : (c.state === "take" ? -1 : 1));
      if (c.state === "order") orderBubble(c.x, 40, c.drink);
      if (c.cup) cup(c.x - 6, 72, c.cup, null);              // 받은 컵을 들고 나간다
    }
    person(MANAGER_X, 77, { skin: P.skins[1], hair: P.hairs[0], shirt: P.cream, pants: P.pants[1] }, null, "mgr");
    clipboard(MANAGER_X, 77, S.mgr.busy > 0, S.t, S.mgr.tally);
  }

  // 움직임을 줄이는 설정이면: 한 장면을 멈춘 채로 그린다.
  function drawStatic() {
    const keep = { customers: S.customers, cups: S.cups, staff: S.staff.map(s => s.job), t: S.t };
    R = seeded(20251231);
    const d1 = chooseDrink(), d2 = chooseDrink();
    const waiter = { ...newCustomer(), x: PICKUP_X, state: "wait", moving: false };
    S.customers = [{ ...newCustomer(), x: REGISTER_X, state: "order", drink: d1, moving: false },
      { ...newCustomer(), x: REGISTER_X - 14, state: "in", moving: false }, waiter,
      { ...newCustomer(), x: 60, state: "take", cup: chooseDrink(), moving: false }];
    S.staff.forEach((s, i) => { const d = chooseDrink(); s.job = { d, t: d.dur * [0.3, 0.65, 0.95][i], dur: d.dur }; });
    S.cups = [{ d: d2, c: waiter, x: PASS_X }];
    S.mgr.busy = 0.5; S.t = 0;
    draw();
    R = Math.random;
    S.customers = keep.customers; S.cups = keep.cups; S.staff.forEach((s, i) => { s.job = keep.staff[i]; }); S.t = keep.t; S.mgr.busy = 0;
    say(lines[0] || "");
  }

  // ── 돌리기 · 멈추기 ───────────────────────────────
  const reduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  let inView = true, running = false, raf = 0, last = 0;
  const still = () => reduce.matches;
  function loop(now) {
    if (!running) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    update(dt); draw();
    raf = requestAnimationFrame(loop);
  }
  function sync() {
    const go = !document.hidden && inView && !still();
    if (go && !running) { running = true; last = performance.now(); raf = requestAnimationFrame(loop); }
    if (!go && running) { running = false; cancelAnimationFrame(raf); }
    if (still()) drawStatic();
  }
  document.addEventListener("visibilitychange", sync);
  if ("IntersectionObserver" in window) new IntersectionObserver(es => { inView = es.some(e => e.isIntersecting); sync(); }).observe(canvas);
  if (reduce.addEventListener) reduce.addEventListener("change", sync);
  draw();
  sync();

  return { setDrinks, setLines, setCaption };
}
