// 수업운영 › 교재 입고 › 배부현황
//  · 입고 확인된 교재(textbook_items, 1줄 = 신청ID+반)마다 반 단위 배부 완료·배부 수량·메모를 기록
//  · 권한: 관리자, 'textbook'(교재 입고 전체) 또는 'textbook-dist'(배부현황만, CM용)
//    'textbook-dist' 는 교재를 읽고 배부 칸(배부완료·배부일·배부자·배부수량·배부메모)만 고칠 수 있음 (보안 규칙)
//  · 배부현황 안의 화면은 위쪽 탭으로 늘려 갑니다 (PAGES 에 추가)
import {
  collection, doc, onSnapshot, writeBatch, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const ITEMS = "textbook_items";
const PAGES = [
  ["class", "반별 배부 체크"],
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

    <style>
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

  const $ = (s) => el.querySelector(s);
  const msg = (t, err = false) => { const m = $("[data-msg]"); m.textContent = t; m.style.color = err ? "var(--danger)" : ""; };

  const unsub = onSnapshot(collection(db, ITEMS), (snap) => {
    all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    setTimeout(render, 0);   // 포커스 이동이 끝난 뒤 그림 (입력 중인 칸 보호)
  }, (e) => msg(`교재 목록을 읽지 못했습니다 (${e.code}). 권한이나 보안 규칙을 확인하세요.`, true));
  ctx.track(() => unsub());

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
  }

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
