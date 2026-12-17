// 수업운영 › 교재 입고 › 배부현황
//  · 입고 확인된 교재(textbook_items, 1줄 = 신청ID+반)마다 반 단위 배부 완료·배부 수량·메모를 기록
//  · 권한: 관리자, 'textbook'(교재 입고 전체) 또는 'textbook-dist'(배부현황만, CM용)
//    'textbook-dist' 는 교재를 읽고 배부 칸(배부완료·배부일·배부자·배부수량·배부메모)만 고칠 수 있음 (보안 규칙)
//  · 학생별 배부: textbook_stocklog (out = 학생에게 나감, in = 재고 들어옴). 조회 + 배부 입력
//  · 배부현황 안의 화면은 위쪽 탭으로 늘려 갑니다 (PAGES 에 추가)
import {
  collection, doc, onSnapshot, writeBatch, serverTimestamp, addDoc, deleteDoc,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const ITEMS = "textbook_items";
const LOG = "textbook_stocklog";   // 입출고 기록 (type out = 학생 배부, in = 재고 입고). 원본 RTDB inv_textbook_stocklog 에서 옮겨옴
const PAGES = [
  ["class", "반별 배부 체크"],
  ["student", "학생별 배부"],
];

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dotDate = (d) => `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
function parseDateStr(s) {
  if (!s) return null;
  s = String(s).trim().replace(/\s/g, "");
  let m;
  if ((m = s.match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})\.?$/))) return new Date(+m[1], m[2] - 1, +m[3]);
  if ((m = s.match(/^(\d{2})\.(\d{1,2})\.(\d{1,2})\.?$/))) return new Date(2000 + +m[1], m[2] - 1, +m[3]);
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return new Date(+m[1], m[2] - 1, +m[3]);
  return null;
}
const fmtDate = (v) => { if (!v) return ""; const d = parseDateStr(v); return d ? dotDate(d) : String(v).trim(); };

export async function mount(el, ctx) {
  const { db } = ctx;
  let all = [];
  let page = PAGES[0][0];
  let distMode = "todo";
  let distPending = false;
  const whoAmI = () => ctx.profile?.name || ctx.user?.displayName || (ctx.user?.email || "").split("@")[0] || "";
  const inQty = (b) => Number(b.실입고수량 ?? b.수량) || 0;

  el.innerHTML = `
    <section class="card">
      <div class="card-head dark"><h2>배부현황</h2><span class="td-stat" data-stat>불러오는 중…</span></div>
      <div class="card-body td-tabs-body">
        <div class="seg" role="tablist">
          ${PAGES.map(([k, l], i) => `<button type="button" data-page="${k}" class="${i ? "" : "on"}">${l}</button>`).join("")}
        </div>
        <span class="muted td-msg" data-msg></span>
      </div>
    </section>

    <section class="card" data-panel="class">
      <div class="card-body">
        <div class="td-sum" data-sum></div>
        <div class="filters" style="margin-top:var(--s3)">
          <div class="seg">
            <button type="button" data-mode="todo" class="on">미배부</button>
            <button type="button" data-mode="done">배부 완료</button>
            <button type="button" data-mode="all">전체</button>
          </div>
          <select class="select" data-dept aria-label="학과"><option value="">학과 전체</option></select>
          <input class="input" data-q placeholder="반 이름·교재명·강사·신청ID 검색" style="flex:1;min-width:220px">
          <span class="muted" data-count style="font-size:13px"></span>
        </div>
        <p class="muted" style="font-size:12px;margin-top:var(--s2)">입고 확인된 교재만 나옵니다. 반에 나눠준 뒤 체크하면 배부일과 체크한 사람이 자동으로 남습니다. 배부 수량은 비워 두면 입고 수량으로 기록됩니다.</p>
        <div class="table-wrap" style="margin-top:var(--s3);max-height:62vh;overflow:auto">
          <table class="table td-table"><thead><tr><th style="width:56px">배부</th><th>반 이름</th><th class="left">교재명</th><th>강사</th><th>신청ID</th><th>입고일</th><th style="width:76px">입고 수량</th><th style="width:84px">배부 수량</th><th class="left" style="width:22%">메모</th><th>배부일 · 배부자</th></tr></thead>
          <tbody data-rows></tbody></table>
        </div>
      </div>
    </section>

    <section class="card" data-panel="student" hidden>
      <div class="card-head"><h2>배부 입력</h2></div>
      <div class="card-body">
        <form class="td-form" data-sform>
          <label class="td-f td-f-wide"><span>교재 (입고 확인된 교재에서 검색)</span>
            <input class="input" data-s-book list="tdBooks" placeholder="교재명·반·강사·신청ID로 검색해서 고르기" autocomplete="off" required>
            <datalist id="tdBooks"></datalist></label>
          <label class="td-f"><span>학번 (여러 명이면 띄어쓰기·쉼표로)</span><input class="input" data-s-sid placeholder="6115 6116" required></label>
          <label class="td-f td-f-s"><span>1인 수량</span><input class="input" type="number" min="1" value="1" data-s-qty required></label>
          <label class="td-f"><span>구분</span><input class="input" data-s-kind value="정규시즌" placeholder="정규시즌"></label>
          <button class="btn" type="submit" data-s-save><i data-lucide="send"></i>배부 기록</button>
        </form>
        <p class="muted td-picked" data-s-picked></p>
      </div>
    </section>

    <section class="card" data-panel="student" hidden>
      <div class="card-head"><h2>입출고 기록</h2><span class="muted" data-s-count></span></div>
      <div class="card-body">
        <div class="td-sum" data-s-sum></div>
        <div class="filters" style="margin-top:var(--s3)">
          <div class="seg">
            <button type="button" data-s-type="out" class="on">학생 배부</button>
            <button type="button" data-s-type="in">재고 입고</button>
            <button type="button" data-s-type="all">전체</button>
          </div>
          <input type="date" class="input" data-s-from style="width:150px" aria-label="시작일">
          <span class="muted">~</span>
          <input type="date" class="input" data-s-to style="width:150px" aria-label="끝일">
          <input class="input" data-s-q placeholder="학번·교재명·선생님·신청ID 검색" style="flex:1;min-width:220px">
        </div>
        <div class="table-wrap" style="margin-top:var(--s3);max-height:62vh;overflow:auto">
          <table class="table"><thead><tr><th>일시</th><th>구분</th><th>학번</th><th class="left">교재명</th><th>반</th><th>선생님</th><th>학과</th><th>수량</th><th class="left">구분 · 메모</th><th>입력</th><th style="width:52px"></th></tr></thead>
          <tbody data-s-rows></tbody></table>
        </div>
      </div>
    </section>

    <style>
      .td-form { display: flex; gap: var(--s3); align-items: flex-end; flex-wrap: wrap; }
      .td-f { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ink-3); min-width: 150px; }
      .td-f-wide { flex: 1; min-width: 300px; }
      .td-f-s { min-width: 80px; width: 90px; }
      .td-picked { font-size: 13px; margin-top: var(--s2); }
      .td-io { font-size: 12px; font-weight: 700; padding: 2px 8px; border-radius: 999px; background: rgba(35,31,32,.06); }
      .td-io.out { background: rgba(26,165,175,.12); color: var(--teal-ink); }
      .td-io.in { background: rgba(255,184,0,.16); color: #9A5B00; }
      .td-del { border: 0; background: transparent; color: var(--ink-3); cursor: pointer; padding: 4px; border-radius: 6px; }
      .td-del:hover { color: var(--danger); background: rgba(220,38,38,.08); }
      .td-del svg { width: 16px; height: 16px; }
      .td-stat { font-size: 13px; color: rgba(255,255,255,.85); font-weight: 600; }
      .td-tabs-body { display: flex; align-items: center; gap: var(--s3); flex-wrap: wrap; padding: var(--s3) var(--s5); }
      .td-msg { font-size: 13px; }
      .seg { display: inline-flex; gap: 2px; padding: 3px; border-radius: 12px; background: rgba(35,31,32,.06); }
      .seg button { border: 0; background: transparent; padding: 7px 14px; border-radius: 9px; font: inherit; font-size: 13px; font-weight: 700; color: var(--ink-2); cursor: pointer; }
      .seg button.on { background: #fff; color: var(--teal-ink); box-shadow: 0 1px 3px rgba(35,31,32,.1); }
      .filters { display: flex; gap: var(--s2); align-items: center; flex-wrap: wrap; }
      .td-sum { display: flex; gap: var(--s3); flex-wrap: wrap; }
      .td-sum div { flex: 1; min-width: 150px; padding: var(--s3) var(--s4); border-radius: var(--r-sm); background: rgba(255,255,255,.7); border: 1px solid var(--line); }
      .td-sum b { display: block; font-size: 22px; color: var(--ink); }
      .td-sum span { font-size: 12px; color: var(--ink-3); }
      .td-sum .is-todo b { color: #9A5B00; }
      .td-sum .is-ok b { color: var(--teal-ink); }
      .td-chk { width: 32px; height: 32px; border-radius: 8px; border: 2px solid rgba(35,31,32,.18); background: #fff; cursor: pointer; display: grid; place-items: center; color: transparent; margin: 0 auto; }
      .td-chk svg { width: 18px; height: 18px; }
      .td-table tr.is-done td { background: rgba(236,250,251,.6); }
      .td-table tr.is-done .td-chk { background: var(--teal); border-color: var(--teal); color: #fff; }
      .td-table input { width: 100%; border: 0; background: transparent; font: inherit; font-size: 13px; padding: 4px; outline: none; border-bottom: 1px solid var(--line); }
      .td-table input[type=number] { text-align: right; }
      .td-who { font-size: 12px; color: var(--ink-2); white-space: nowrap; }
    </style>`;

  window.lucide?.createIcons();
  const $ = (s) => el.querySelector(s);
  const msg = (t, err = false) => { const m = $("[data-msg]"); m.textContent = t; m.style.color = err ? "var(--danger)" : ""; };

  const unsub = onSnapshot(collection(db, ITEMS), (snap) => {
    all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    setTimeout(render, 0);   // 포커스 이동이 끝난 뒤 그림 (입력 중인 칸 보호)
  }, (e) => msg(`교재 목록을 읽지 못했습니다 (${e.code}). 권한이나 보안 규칙을 확인하세요.`, true));
  ctx.track(() => unsub());
  let logs = [];
  const unsubLog = onSnapshot(collection(db, LOG), (snap) => {
    logs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (page === "student") renderStudent();
  }, (e) => msg(`입출고 기록을 읽지 못했습니다 (${e.code}). 보안 규칙을 확인하세요.`, true));
  ctx.track(() => unsubLog());

  // 배부 칸만 고침 (CM 권한은 규칙에서 이 칸들만 허용)
  async function patch(id, data) {
    try {
      const b = writeBatch(db);
      b.set(doc(db, ITEMS, id), { ...data, 수정: serverTimestamp() }, { merge: true });
      await b.commit();
    } catch (e) { msg(`저장하지 못했습니다 (${e.code || e.message})`, true); }
  }

  el.querySelectorAll("[data-page]").forEach((b) => b.addEventListener("click", () => {
    page = b.dataset.page;
    el.querySelectorAll("[data-page]").forEach((x) => x.classList.toggle("on", x === b));
    el.querySelectorAll("[data-panel]").forEach((p) => { p.hidden = p.dataset.panel !== page; });
    render();
  }));

  function render() {
    const got = all.filter((b) => b.입고확인);
    const doneN = got.filter((b) => b.배부완료).length;
    $("[data-stat]").textContent = `배부 완료 ${doneN} / 입고 완료 ${got.length}`;
    if (page === "class") renderClass(got, doneN);
    if (page === "student") { renderBooks(got); renderStudent(); }
  }

  // ── 학생별 배부 (입출고 기록) ──
  const myEmail = (ctx.profile?.email || ctx.user?.email || "").toLowerCase();
  const fullTextbook = ctx.profile?.role === "admin" || (ctx.profile?.menus || []).includes("textbook");
  let sType = "out";
  let bookMap = new Map();   // 표시 문구 → 교재
  const bookLabel = (b) => `${b.신청제목 || ""} | ${b.반이름 || b.반코드 || ""} | ${b.강사 || ""} | ${b.id}`;
  function renderBooks(got) {
    bookMap = new Map(got.map((b) => [bookLabel(b), b]));
    el.querySelector("#tdBooks").innerHTML = [...bookMap.keys()].sort((a, b) => a.localeCompare(b, "ko")).map((k) => `<option value="${esc(k)}">`).join("");
    pickedBook();
  }
  function pickedBook() {
    const b = bookMap.get($("[data-s-book]").value);
    if (!b) { $("[data-s-picked]").textContent = $("[data-s-book]").value ? "목록에서 교재를 골라주세요." : ""; return null; }
    const out = logs.filter((l) => l.invId === b.id && l.type === "out").reduce((n, l) => n + (Number(l.수량) || 0), 0);
    $("[data-s-picked]").textContent = `선택: ${b.신청제목} · ${b.반이름 || b.반코드} · ${b.강사} — 입고 ${inQty(b)}권, 지금까지 학생 배부 ${out}권`;
    return b;
  }
  $("[data-s-book]").addEventListener("input", pickedBook);
  $("[data-sform]").addEventListener("submit", async (e) => {
    e.preventDefault();
    const b = pickedBook(); if (!b) return;
    const sids = [...new Set($("[data-s-sid]").value.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean))];
    const qty = Number($("[data-s-qty]").value) || 1;
    if (!sids.length) return;
    if (sids.length > 1 && !confirm(`${b.신청제목}\n학생 ${sids.length}명에게 ${qty}권씩 배부 기록을 남깁니다. 진행할까요?`)) return;
    $("[data-s-save]").disabled = true;
    try {
      for (const sid of sids) {
        await addDoc(collection(db, LOG), {
          invId: b.id, ts: new Date().toISOString(), type: "out",
          선생님: b.강사 || "", 수량: qty, 책제목: b.신청제목 || "", 학과: b.학과 || "",
          학번: sid, 학생: $("[data-s-kind]").value.trim(),
          입력자: myEmail, 입력자이름: whoAmI(), 출처: "qsa", 등록: serverTimestamp(),
        });
      }
      msg(`${sids.length}명 배부 기록을 남겼습니다.`);
      $("[data-s-sid]").value = ""; $("[data-s-sid]").focus();
    } catch (er) { msg(`기록하지 못했습니다 (${er.code || er.message})`, true); }
    $("[data-s-save]").disabled = false;
  });
  el.querySelectorAll("[data-s-type]").forEach((b) => b.addEventListener("click", () => {
    sType = b.dataset.sType;
    el.querySelectorAll("[data-s-type]").forEach((x) => x.classList.toggle("on", x === b));
    renderStudent();
  }));
  ["[data-s-from]", "[data-s-to]"].forEach((s) => $(s).addEventListener("change", renderStudent));
  $("[data-s-q]").addEventListener("input", renderStudent);
  const tsDate = (ts) => { const d = new Date(ts); return isNaN(d) ? null : d; };
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  function renderStudent() {
    const from = $("[data-s-from]").value, to = $("[data-s-to]").value, q = $("[data-s-q]").value.trim().toLowerCase();
    const list = logs.filter((l) => {
      if (sType !== "all" && l.type !== sType) return false;
      const d = tsDate(l.ts);
      if (from && (!d || ymd(d) < from)) return false;
      if (to && (!d || ymd(d) > to)) return false;
      if (q && ![l.학번, l.책제목, l.선생님, l.invId, l.학과, l.메모].some((v) => String(v || "").toLowerCase().includes(q))) return false;
      return true;
    }).sort((a, b) => String(b.ts || "").localeCompare(String(a.ts || "")));
    const outs = list.filter((l) => l.type === "out");
    $("[data-s-sum]").innerHTML = `
      <div><b>${list.length}</b><span>기록</span></div>
      <div class="is-ok"><b>${new Set(outs.map((l) => l.학번).filter(Boolean)).size}</b><span>배부받은 학생 (명)</span></div>
      <div><b>${outs.reduce((n, l) => n + (Number(l.수량) || 0), 0)}</b><span>학생 배부 수량 (권)</span></div>
      <div class="is-todo"><b>${list.filter((l) => l.type === "in").reduce((n, l) => n + (Number(l.수량) || 0), 0)}</b><span>재고 입고 수량 (권)</span></div>`;
    $("[data-s-count]").textContent = `${list.length}건`;
    const fmtTs = (ts) => { const d = tsDate(ts); return d ? `${dotDate(d)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : esc(ts || ""); };
    $("[data-s-rows]").innerHTML = list.length ? list.slice(0, 1500).map((l) => {
      const canDel = fullTextbook || (l.입력자 && l.입력자 === myEmail);
      return `<tr data-lid="${esc(l.id)}">
        <td>${fmtTs(l.ts)}</td><td><span class="td-io ${l.type === "out" ? "out" : l.type === "in" ? "in" : ""}">${l.type === "out" ? "학생 배부" : l.type === "in" ? "재고 입고" : esc(l.type || "")}</span></td>
        <td>${esc(l.학번 || "")}</td><td class="left">${esc(l.책제목 || "")}</td><td>${esc(String(l.invId || "").split("_").slice(1).join("_"))}</td>
        <td>${esc(l.선생님 || "")}</td><td>${esc(l.학과 || "")}</td><td>${esc(l.수량 ?? "")}</td>
        <td class="left">${esc([l.학생, l.메모].filter(Boolean).join(" · "))}</td>
        <td class="td-who">${esc(l.입력자이름 || (l.출처 === "qsa" ? l.입력자 : "기존 기록"))}</td>
        <td>${canDel ? `<button class="td-del" type="button" data-s-del title="기록 삭제"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg></button>` : ""}</td></tr>`;
    }).join("") + (list.length > 1500 ? `<tr><td colspan="11" class="muted">앞의 1500건만 표시합니다. 날짜·검색으로 좁혀 주세요.</td></tr>` : "")
      : `<tr><td colspan="11" class="muted" style="padding:var(--s6)">해당하는 기록이 없습니다</td></tr>`;
  }
  $("[data-s-rows]").addEventListener("click", async (e) => {
    if (!e.target.closest("[data-s-del]")) return;
    const l = logs.find((x) => x.id === e.target.closest("[data-lid]").dataset.lid); if (!l) return;
    if (!confirm(`${l.학번 || ""} · ${l.책제목 || ""} · ${l.수량 ?? ""}권\n이 기록을 삭제할까요? 되돌릴 수 없습니다.`)) return;
    try { await deleteDoc(doc(db, LOG, l.id)); msg("기록을 삭제했습니다."); }
    catch (er) { msg(`삭제하지 못했습니다 (${er.code || er.message}). 본인이 남긴 기록만 지울 수 있습니다.`, true); }
  });

  // ── 반별 배부 체크 ──
  el.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => {
    distMode = b.dataset.mode;
    el.querySelectorAll("[data-mode]").forEach((x) => x.classList.toggle("on", x === b));
    render();
  }));
  $("[data-dept]").addEventListener("change", render);
  $("[data-q]").addEventListener("input", render);

  function renderClass(got, doneN) {
    // 수량·메모를 입력하는 중이면 다 쓸 때까지 다시 그리지 않음 (입력값이 지워지지 않게)
    if ($("[data-rows]").contains(document.activeElement) && document.activeElement.tagName === "INPUT") { distPending = true; return; }
    distPending = false;
    $("[data-sum]").innerHTML = `
      <div><b>${got.length}</b><span>입고 완료</span></div>
      <div class="is-todo"><b>${got.length - doneN}</b><span>입고됐지만 아직 배부 안 됨</span></div>
      <div class="is-ok"><b>${doneN}</b><span>배부 완료</span></div>`;
    const sel = $("[data-dept]"), cur = sel.value;
    sel.innerHTML = `<option value="">학과 전체</option>` + [...new Set(got.map((b) => b.학과).filter(Boolean))].sort().map((d) => `<option>${esc(d)}</option>`).join("");
    sel.value = cur;
    const dept = sel.value, q = $("[data-q]").value.trim().toLowerCase();
    const list = got.filter((b) => {
      if (distMode === "todo" && b.배부완료) return false;
      if (distMode === "done" && !b.배부완료) return false;
      if (dept && b.학과 !== dept) return false;
      if (q && ![b.반이름, b.신청제목, b.강사, b.신청ID, b.반코드].some((v) => String(v || "").toLowerCase().includes(q))) return false;
      return true;
    }).sort((a, b) => String(a.반이름 || a.반코드 || "").localeCompare(String(b.반이름 || b.반코드 || ""), "ko")
      || ((parseDateStr(b.입고확인일) || 0) - (parseDateStr(a.입고확인일) || 0)));
    $("[data-count]").textContent = `${list.length}건`;
    $("[data-rows]").innerHTML = list.length ? list.slice(0, 1500).map((b) => `<tr class="${b.배부완료 ? "is-done" : ""}" data-did="${esc(b.id)}">
      <td><button class="td-chk" type="button" data-toggle title="${b.배부완료 ? "배부 완료 취소" : "배부 완료"}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></button></td>
      <td>${esc(b.반이름 || b.반코드 || "")}</td><td class="left">${esc(b.신청제목 || "")}</td><td>${esc(b.강사 || "")}</td><td>${esc(b.신청ID)}</td>
      <td>${esc(fmtDate(b.입고확인일))}</td><td>${inQty(b)}</td>
      <td><input type="number" min="0" data-qty value="${b.배부수량 ?? ""}" placeholder="${inQty(b)}"></td>
      <td class="left"><input data-memo value="${esc(b.배부메모 || "")}" placeholder="결석자 미배부 등"></td>
      <td class="td-who">${b.배부완료 ? `${esc(fmtDate(b.배부일))} · ${esc(b.배부자 || "")}` : ""}</td></tr>`).join("")
      + (list.length > 1500 ? `<tr><td colspan="10" class="muted">앞의 1500건만 표시합니다. 검색으로 좁혀 주세요.</td></tr>` : "")
      : `<tr><td colspan="10" class="muted" style="padding:var(--s6)">${distMode === "todo" ? "배부 안 된 교재가 없습니다" : "해당하는 교재가 없습니다"}</td></tr>`;
  }
  $("[data-rows]").addEventListener("click", (e) => {
    if (!e.target.closest("[data-toggle]")) return;
    const tr = e.target.closest("[data-did]"); const b = all.find((x) => x.id === tr.dataset.did); if (!b) return;
    if (b.배부완료) {
      if (!confirm(`${b.반이름 || b.반코드} · ${b.신청제목}\n배부 완료를 취소할까요?`)) return;
      patch(b.id, { 배부완료: false, 배부일: "", 배부자: "" });
    } else {
      const qv = tr.querySelector("[data-qty]").value;
      patch(b.id, { 배부완료: true, 배부일: dotDate(new Date()), 배부자: whoAmI(), 배부수량: qv === "" ? inQty(b) : Number(qv) });
    }
  });
  $("[data-rows]").addEventListener("focusout", () => setTimeout(() => { if (distPending) render(); }, 0));
  $("[data-rows]").addEventListener("change", (e) => {
    const tr = e.target.closest("[data-did]"); if (!tr) return;
    if (e.target.matches("[data-qty]")) patch(tr.dataset.did, { 배부수량: e.target.value === "" ? null : Number(e.target.value) });
    if (e.target.matches("[data-memo]")) patch(tr.dataset.did, { 배부메모: e.target.value });
  });
}
