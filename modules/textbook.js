// 수업운영 › 교재 입고
//  · 원본 「교재 입고 확인」(wrtpny5-beep/quetta-textbook) 기능을 QSA 화면으로 옮김 (PC용, 음성 모드 제외)
//  · 데이터: QSA DB textbook_items(교재, 문서 ID = 신청ID_반코드) / textbook_manual(수기 입력) / textbook_meta/dsaConfig
//  · 교재 목록은 파피 동기화(GitHub Actions)가 textbook_items 에 넣고, 여기서는 입고 확인·비고·인수증·DSA 내보내기를 함
//  · 권한: 관리자 또는 'textbook'
import {
  collection, doc, onSnapshot, getDoc, getDocs, setDoc, writeBatch, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const ITEMS = "textbook_items";
const MANUAL = "textbook_manual";
const META = ["textbook_meta", "dsaConfig"];
const REMOVED = ["textbook_meta", "removed"];   // 목록 리뉴로 지운 교재 키 (동기화가 다시 넣지 않게)
const XLSX_URL = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
const PAPA_URL = "https://cdnjs.cloudflare.com/ajax/libs/PapaParse/5.4.1/papaparse.min.js";
const DSA_COLS = ["기수", "년도", "계열", "반코드", "반이름", "학과", "강사", "과목코드", "과목명", "원고ID", "신청IDX", "신청제목", "수량", "타입", "입고일", "입고확인일", "강의예정일", "교재사용기한"];
const RAW_COLS = [["신청ID", "신청ID"], ["신청제목", "신청제목"], ["강사", "강사"], ["학과", "학과"], ["반 코드", "반코드"], ["반 이름", "반이름"], ["계열", "계열"], ["수량", "수량"], ["타입", "타입"], ["원고ID", "원고ID"], ["예상입고일", "예상입고일"], ["입고확인일", "입고확인일"], ["강의예정일", "강의예정일"], ["교재사용기한", "교재사용기한"], ["입고 날짜", "입고날짜"]];

const pad = (n) => String(n).padStart(2, "0");
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dotDate = (d) => `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;

function loadScript(globalName, src) {
  if (window[globalName]) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = src; s.onload = res;
    s.onerror = () => rej(new Error(`도구를 불러오지 못했습니다: ${globalName}`));
    document.head.append(s);
  });
}

// 날짜 문자열 → Date (YYYY.M.D / YY.M.D / YYYY-MM-DD / M/D)
function parseDateStr(s) {
  if (!s) return null;
  s = String(s).trim().replace(/\s/g, "");
  let m;
  if ((m = s.match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})\.?$/))) return new Date(+m[1], m[2] - 1, +m[3]);
  if ((m = s.match(/^(\d{2})\.(\d{1,2})\.(\d{1,2})\.?$/))) return new Date(2000 + +m[1], m[2] - 1, +m[3]);
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return new Date(+m[1], m[2] - 1, +m[3]);
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})$/))) return new Date(new Date().getFullYear(), m[1] - 1, +m[2]);
  return null;
}
function fmtDate(v) {
  if (!v) return "";
  if (typeof v === "number") return dotDate(new Date(v));
  const d = parseDateStr(v);
  return d ? dotDate(d) : String(v).trim();
}
// DSA 기수: 강의예정일 기준 10월~ 3기, 7월~ 2기, 그 전 1기 (연도는 강의예정일의 연도)
function dsaTerm(b) {
  const d = parseDateStr(b.강의예정일 || "") || parseDateStr(b.입고확인일 || "");
  const y = d ? d.getFullYear() : new Date().getFullYear();
  const mth = d ? d.getMonth() + 1 : 1;
  return { 기수: mth >= 10 ? "3기" : mth >= 7 ? "2기" : "1기", 년도: String(y) };
}
const bundlesOf = (qty, pages) => (pages > 0 ? Math.ceil((qty * pages) / 4000) : null);
const keyOf = (sid, rc) => {
  const c = String(rc || "").trim().replace(/[.#$[\]/]/g, "");
  return c ? `${sid}_${c}` : sid;
};

export async function mount(el, ctx) {
  const { db } = ctx;
  let all = [];            // [{id, ...필드}]
  let dsaLastDate = "";
  let tab = "check";
  let mode = "pending";
  let pinned = [];
  let manual = [];         // [{key, 교재명, 강사, 수량, 묶음수, 비고}]
  const today = new Date();
  const todayYMD = ymd(today);

  el.innerHTML = `
    <section class="card">
      <div class="card-head dark"><h2>교재 입고</h2><span class="tb-stat" data-stat>불러오는 중…</span></div>
      <div class="card-body tb-tabs-body">
        <div class="seg tb-tabs" role="tablist">
          <button type="button" data-tab="check" class="on">입고 확인</button>
          <button type="button" data-tab="receipt">인수증</button>
          <button type="button" data-tab="dist">배부현황</button>
          <button type="button" data-tab="dsa">DSA 목록</button>
          <button type="button" data-tab="raw">전체 목록</button>
          <button type="button" data-tab="upload">목록 갱신</button>
        </div>
        <span class="muted tb-msg" data-msg></span>
      </div>
    </section>

    <section class="card" data-panel="check">
      <div class="card-body">
        <div class="filters tb-filters">
          <div class="seg" data-modes>
            <button type="button" data-mode="pending" class="on">미확인</button>
            <button type="button" data-mode="today">오늘 입고 예정</button>
            <button type="button" data-mode="overdue">지연</button>
            <button type="button" data-mode="all">전체</button>
          </div>
          <select class="select" data-dept aria-label="학과"><option value="">학과 전체</option></select>
          <input class="input" data-q placeholder="교재명·강사·신청ID 검색" style="flex:1;min-width:200px">
          <input class="input" data-pin placeholder="신청ID 입력 후 Enter → 맨 위로" style="width:220px">
        </div>
        <p class="muted" style="font-size:12px;margin-top:var(--s2)">입고 안 된 교재는 예상입고일이 2개월 넘게 지나면 목록에서 숨깁니다 (전체 목록 탭에서는 보임).</p>
        <div class="tb-cards" data-cards></div>
      </div>
    </section>

    <section class="card" data-panel="receipt" hidden>
      <div class="card-head"><h2>교재 입고 내역 (인수증)</h2><span class="muted" data-rcpt-count></span></div>
      <div class="card-body">
        <div class="filters">
          <input type="date" class="input" data-rcpt-date style="width:170px">
          <button class="btn btn-line" type="button" data-rcpt-today>오늘</button>
          <button class="btn btn-line" type="button" data-rcpt-all>전체 기간</button>
          <span style="flex:1"></span>
          <button class="btn" type="button" data-rcpt-print><i data-lucide="printer"></i>인쇄 / PDF</button>
        </div>
        <div class="table-wrap" style="margin-top:var(--s4)">
          <table class="table"><thead><tr><th style="width:52px">NO.</th><th style="width:80px">신청ID</th><th class="left">교재명</th><th>강사</th><th>신청</th><th>묶음수</th><th class="left" style="width:28%">비고</th></tr></thead>
          <tbody data-rcpt-rows></tbody></table>
        </div>
        <div class="tb-manual">
          <div class="tb-manual-head">
            <div><b>기타 교재 수기 입력</b><div class="muted" style="font-size:12px">파피 외 경로로 들어온 교재를 적어 두면 인수증에 함께 나옵니다.</div></div>
            <div style="display:flex;gap:var(--s2)">
              <button class="btn btn-line" type="button" data-man-add><i data-lucide="plus"></i>행 추가</button>
              <button class="btn" type="button" data-man-save><i data-lucide="save"></i>저장</button>
            </div>
          </div>
          <div class="table-wrap"><table class="table tb-man-table"><thead><tr><th class="left">교재명</th><th style="width:120px">강사</th><th style="width:80px">수량</th><th style="width:80px">묶음수</th><th class="left">비고</th><th style="width:44px"></th></tr></thead>
          <tbody data-man-rows></tbody></table></div>
        </div>
      </div>
    </section>

    <section class="card" data-panel="dist" hidden>
      <div class="card-head"><h2>배부현황</h2><span class="muted" data-dist-count></span></div>
      <div class="card-body">
        <div class="tb-dist-sum" data-dist-sum></div>
        <div class="filters" style="margin-top:var(--s3)">
          <div class="seg" data-dist-modes>
            <button type="button" data-dist-mode="todo" class="on">미배부</button>
            <button type="button" data-dist-mode="done">배부 완료</button>
            <button type="button" data-dist-mode="all">전체</button>
          </div>
          <select class="select" data-dist-dept aria-label="학과"><option value="">학과 전체</option></select>
          <input class="input" data-dist-q placeholder="반 이름·교재명·강사·신청ID 검색" style="flex:1;min-width:220px">
        </div>
        <p class="muted" style="font-size:12px;margin-top:var(--s2)">입고 확인된 교재만 나옵니다. 반에 나눠준 뒤 체크하면 배부일과 체크한 사람이 자동으로 남습니다. 배부 수량은 비워 두면 입고 수량으로 기록됩니다.</p>
        <div class="table-wrap" style="margin-top:var(--s3);max-height:62vh;overflow:auto">
          <table class="table tb-dist-table"><thead><tr><th style="width:56px">배부</th><th>반 이름</th><th class="left">교재명</th><th>강사</th><th>신청ID</th><th>입고일</th><th style="width:76px">입고 수량</th><th style="width:84px">배부 수량</th><th class="left" style="width:22%">메모</th><th>배부일 · 배부자</th></tr></thead>
          <tbody data-dist-rows></tbody></table>
        </div>
      </div>
    </section>

    <section class="card" data-panel="dsa" hidden>
      <div class="card-head"><h2>DSA 업로드 목록</h2><span class="muted" data-dsa-count></span></div>
      <div class="card-body">
        <div class="filters">
          <label class="muted" style="font-size:13px">마지막 DSA 업로드일</label>
          <input type="date" class="input" data-dsa-date style="width:170px">
          <span class="muted" data-dsa-label style="font-size:13px;flex:1"></span>
          <button class="btn" type="button" data-dsa-xlsx><i data-lucide="file-down"></i>엑셀 다운로드</button>
        </div>
        <div class="table-wrap" style="margin-top:var(--s4);max-height:62vh;overflow:auto">
          <table class="table"><thead><tr>${DSA_COLS.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody data-dsa-rows></tbody></table>
        </div>
      </div>
    </section>

    <section class="card" data-panel="raw" hidden>
      <div class="card-head"><h2>전체 목록</h2><span class="muted" data-raw-count></span></div>
      <div class="card-body">
        <div class="filters">
          <input class="input" data-raw-q placeholder="교재명·강사·신청ID 검색" style="flex:1;min-width:200px">
          <select class="select" data-raw-status><option value="">전체</option><option value="true">입고 완료</option><option value="false">미입고</option></select>
        </div>
        <div class="table-wrap" style="margin-top:var(--s4);max-height:62vh;overflow:auto">
          <table class="table"><thead><tr>${RAW_COLS.map(([h]) => `<th>${h}</th>`).join("")}<th>상태</th></tr></thead><tbody data-raw-rows></tbody></table>
        </div>
      </div>
    </section>

    <section class="card" data-panel="upload" hidden>
      <div class="card-head"><h2>목록 리뉴 (더 쓰지 않는 교재 지우기)</h2><span class="muted" data-renew-count></span></div>
      <div class="card-body">
        <p class="muted" style="line-height:1.7">고른 날짜보다 <b>강의예정일이 앞선 교재</b>를 QSA 목록에서 완전히 지웁니다. 강의예정일이 비어 있는 교재는 지우지 않습니다.<br>
          지운 교재는 파피 동기화가 다시 넣지 않도록 '지운 교재' 목록에 남겨 둡니다. 지우기 직전에 지울 교재 목록이 엑셀(CSV)로 자동 저장됩니다.</p>
        <div class="filters" style="margin-top:var(--s3)">
          <label class="muted" style="font-size:13px">강의예정일이</label>
          <input type="date" class="input" data-renew-date style="width:170px">
          <label class="muted" style="font-size:13px">보다 앞선 교재</label>
          <button class="btn btn-line" type="button" data-renew-preview><i data-lucide="list-filter"></i>대상 보기</button>
          <span style="flex:1"></span>
          <button class="btn btn-danger" type="button" data-renew-run disabled><i data-lucide="trash-2"></i>목록 리뉴</button>
        </div>
        <p class="muted" data-renew-msg style="margin-top:var(--s2);font-size:13px"></p>
        <div class="table-wrap" data-renew-wrap hidden style="margin-top:var(--s3);max-height:46vh;overflow:auto">
          <table class="table"><thead><tr><th>신청ID</th><th class="left">교재명</th><th>강사</th><th>반 이름</th><th>강의예정일</th><th>교재사용기한</th><th>상태</th></tr></thead><tbody data-renew-rows></tbody></table>
        </div>
      </div>
      <div class="card-head"><h2>교재 목록 갱신 (파일)</h2></div>
      <div class="card-body">
        <p class="muted" style="line-height:1.7">평소에는 파피 동기화가 자동으로 넣습니다. 동기화가 멈췄을 때만 교재 사이트에서 받은 <b>Excel(.xlsx)</b> 또는 <b>CSV</b>를 올리세요.<br>
          이미 한 입고 확인·비고·권당페이지수는 그대로 지켜집니다.</p>
        <div class="filters" style="margin-top:var(--s3)">
          <input type="file" class="input" data-up-file accept=".csv,.xlsx,.xls" style="flex:1">
          <button class="btn" type="button" data-up-run disabled><i data-lucide="upload"></i>업로드 실행</button>
        </div>
        <p class="muted" data-up-msg style="margin-top:var(--s2);font-size:13px"></p>
      </div>
      <div class="card-head"><h2>입고 여부 일괄 처리</h2></div>
      <div class="card-body">
        <p class="muted" style="line-height:1.7">raw CSV 에서 <b>입고 여부 = True</b> 인 항목만 골라 입고 완료로 처리합니다.</p>
        <div class="filters" style="margin-top:var(--s3)">
          <input type="file" class="input" data-bulk-file accept=".csv" style="flex:1">
          <button class="btn" type="button" data-bulk-run disabled><i data-lucide="check-check"></i>완료 처리</button>
        </div>
        <p class="muted" data-bulk-msg style="margin-top:var(--s2);font-size:13px"></p>
      </div>
    </section>

    <style>
      .tb-stat { font-size: 13px; color: rgba(255,255,255,.85); font-weight: 600; }
      .tb-tabs-body { display: flex; align-items: center; gap: var(--s3); flex-wrap: wrap; padding: var(--s3) var(--s5); }
      .tb-msg { font-size: 13px; }
      .seg { display: inline-flex; gap: 2px; padding: 3px; border-radius: 12px; background: rgba(35,31,32,.06); }
      .seg button { border: 0; background: transparent; padding: 7px 14px; border-radius: 9px; font: inherit; font-size: 13px; font-weight: 700; color: var(--ink-2); cursor: pointer; }
      .seg button.on { background: #fff; color: var(--teal-ink); box-shadow: 0 1px 3px rgba(35,31,32,.1); }
      .filters { display: flex; gap: var(--s2); align-items: center; flex-wrap: wrap; }
      .tb-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: var(--s3); margin-top: var(--s4); }
      .tb-card { display: flex; gap: var(--s3); padding: var(--s4); border-radius: var(--r-sm); background: rgba(255,255,255,.78); border: 1px solid var(--line); }
      .tb-card.is-done { background: rgba(236,250,251,.85); border-color: rgba(0,178,190,.35); }
      .tb-card.is-m { border-left: 4px solid var(--peri); }
      .tb-card.is-pin { box-shadow: 0 0 0 2px var(--teal); }
      .tb-chk { flex: none; width: 40px; height: 40px; border-radius: 10px; border: 2px solid rgba(35,31,32,.18); background: #fff; cursor: pointer; display: grid; place-items: center; color: transparent; }
      .tb-chk svg { width: 22px; height: 22px; }
      .tb-card.is-done .tb-chk { background: var(--teal); border-color: var(--teal); color: #fff; }
      .tb-body { flex: 1; min-width: 0; }
      .tb-title { font-size: 15px; font-weight: 800; color: var(--ink); line-height: 1.4; margin-bottom: 4px; word-break: keep-all; }
      .tb-sub { font-size: 13px; color: var(--ink-2); display: flex; gap: var(--s2); flex-wrap: wrap; margin-bottom: var(--s2); }
      .tb-sub b { color: var(--teal-ink); }
      .tb-badges { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: var(--s2); }
      .badge.warn { background: #FFF4E0; color: #9A5B00; }
      .badge.peri { background: var(--peri-soft); color: var(--peri-ink); }
      .tb-note { width: 100%; height: 34px; font-size: 13px; }
      .tb-empty { grid-column: 1 / -1; text-align: center; padding: var(--s10); color: var(--ink-3); }
      .tb-manual { margin-top: var(--s5); padding: var(--s4); border-radius: var(--r-sm); background: rgba(255,255,255,.5); border: 1px solid var(--line); }
      .tb-manual-head { display: flex; justify-content: space-between; align-items: center; gap: var(--s3); margin-bottom: var(--s3); flex-wrap: wrap; }
      .tb-man-table input, .tb-rcpt-note { width: 100%; border: 0; background: transparent; font: inherit; font-size: 13px; padding: 4px; outline: none; border-bottom: 1px solid var(--line); }
      .tb-man-table input[type=number] { text-align: right; }
      .tb-del { border: 0; background: none; color: var(--ink-3); cursor: pointer; font-size: 16px; }
      tr.is-done td { background: rgba(236,250,251,.6); }
      .tb-dist-sum { display: flex; gap: var(--s3); flex-wrap: wrap; }
      .tb-dist-sum div { flex: 1; min-width: 150px; padding: var(--s3) var(--s4); border-radius: var(--r-sm); background: rgba(255,255,255,.7); border: 1px solid var(--line); }
      .tb-dist-sum b { display: block; font-size: 22px; color: var(--ink); }
      .tb-dist-sum span { font-size: 12px; color: var(--ink-3); }
      .tb-dist-sum .is-todo b { color: #9A5B00; }
      .tb-dist-sum .is-ok b { color: var(--teal-ink); }
      .tb-dist-table .tb-chk { width: 32px; height: 32px; border-radius: 8px; margin: 0 auto; }
      .tb-dist-table .tb-chk svg { width: 18px; height: 18px; }
      .tb-dist-table tr.is-done .tb-chk { background: var(--teal); border-color: var(--teal); color: #fff; }
      .tb-dist-table input { width: 100%; border: 0; background: transparent; font: inherit; font-size: 13px; padding: 4px; outline: none; border-bottom: 1px solid var(--line); }
      .tb-dist-table input[type=number] { text-align: right; }
      .tb-dist-who { font-size: 12px; color: var(--ink-2); white-space: nowrap; }    </style>`;
  window.lucide?.createIcons();

  const $ = (s) => el.querySelector(s);
  const msg = (t, err = false) => { const m = $("[data-msg]"); m.textContent = t; m.style.color = err ? "var(--danger)" : ""; };

  // ── 데이터 구독 ──
  const unsub1 = onSnapshot(collection(db, ITEMS), (snap) => {
    all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    all.sort((a, b) => String(a.신청ID).localeCompare(String(b.신청ID)));
    buildDept();
    renderAll();
  }, (e) => msg(`교재 목록을 읽지 못했습니다 (${e.code}). 보안 규칙을 확인하세요.`, true));
  const unsub2 = onSnapshot(doc(db, ...META), (s) => {
    dsaLastDate = s.exists() ? s.data().lastUploadDate || "" : "";
    $("[data-dsa-date]").value = dsaLastDate;
    if (tab === "dsa") renderDSA();
  }, () => {});
  ctx.track(() => { unsub1(); unsub2(); });

  function renderAll() {
    const done = all.filter((b) => b.입고확인).length;
    $("[data-stat]").textContent = `입고 확인 ${done} / 전체 ${all.length}`;
    if (tab === "check") renderCheck();
    if (tab === "receipt") renderReceipt();
    if (tab === "dist") setTimeout(renderDist, 0);   // 포커스 이동이 끝난 뒤 그림 (입력 중인 칸 보호)
    if (tab === "dsa") renderDSA();
    if (tab === "raw") renderRaw();
  }

  function buildDept() {
    const sel = $("[data-dept]"); const cur = sel.value;
    const depts = [...new Set(all.map((b) => b.학과).filter(Boolean))].sort();
    sel.innerHTML = `<option value="">학과 전체</option>` + depts.map((d) => `<option>${esc(d)}</option>`).join("");
    sel.value = cur;
  }

  // ── 쓰기 도우미: 여러 문서에 같은 변경 (batch, merge) ──
  async function patch(ids, data) {
    try {
      for (let i = 0; i < ids.length; i += 400) {
        const b = writeBatch(db);
        ids.slice(i, i + 400).forEach((id) => b.set(doc(db, ITEMS, id), { ...data, 수정: serverTimestamp() }, { merge: true }));
        await b.commit();
      }
    } catch (e) { msg(`저장하지 못했습니다 (${e.code || e.message})`, true); }
  }

  // ── 탭 ──
  el.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
    tab = b.dataset.tab;
    el.querySelectorAll("[data-tab]").forEach((x) => x.classList.toggle("on", x === b));
    el.querySelectorAll("[data-panel]").forEach((p) => { p.hidden = p.dataset.panel !== tab; });
    if (tab === "receipt") { if (!$("[data-rcpt-date]").value) $("[data-rcpt-date]").value = todayYMD; loadManual(); }
    renderAll();
  }));

  // ── 입고 확인 ──
  el.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => {
    mode = b.dataset.mode;
    el.querySelectorAll("[data-mode]").forEach((x) => x.classList.toggle("on", x === b));
    renderCheck();
  }));
  $("[data-dept]").addEventListener("change", renderCheck);
  $("[data-q]").addEventListener("input", renderCheck);
  $("[data-pin]").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const v = e.target.value.trim(); if (!v) return;
    pinned = [v, ...pinned.filter((x) => x !== v)];
    e.target.value = "";
    renderCheck();
    if (!all.some((b) => String(b.신청ID) === v)) msg(`신청ID ${v} 교재가 목록에 없습니다.`, true);
    else { msg(""); el.querySelector(`[data-sid="${CSS.escape(v)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" }); }
  });

  function renderCheck() {
    const dept = $("[data-dept]").value;
    const q = $("[data-q]").value.trim().toLowerCase();
    const t0 = new Date(todayYMD);
    const twoAgo = new Date(t0); twoAgo.setMonth(twoAgo.getMonth() - 2);
    const list = all.filter((b) => {
      const d = parseDateStr(b.예상입고일 || "");
      if (mode === "pending" && b.입고확인) return false;
      if (mode === "today" && !(d && ymd(d) === todayYMD)) return false;
      if (mode === "overdue" && (b.입고확인 || !d || d >= t0)) return false;
      if (!b.입고확인 && d && d < twoAgo && !pinned.includes(String(b.신청ID))) return false;
      if (dept && b.학과 !== dept) return false;
      if (q && !(b.신청제목 || "").toLowerCase().includes(q) && !(b.강사 || "").toLowerCase().includes(q) && !String(b.신청ID || "").includes(q)) return false;
      return true;
    });
    const groups = Object.values(list.reduce((m, b) => { const k = String(b.신청ID || b.id); (m[k] = m[k] || []).push(b); return m; }, {}));
    groups.sort((a, b) => {
      const ai = pinned.indexOf(String(a[0].신청ID)), bi = pinned.indexOf(String(b[0].신청ID));
      if (ai !== -1 || bi !== -1) return (ai === -1 ? 1e9 : ai) - (bi === -1 ? 1e9 : bi);
      const da = parseDateStr(a[0].예상입고일 || ""), dbb = parseDateStr(b[0].예상입고일 || "");
      if (!da && !dbb) return 0; if (!da) return 1; if (!dbb) return -1;
      const af = da >= t0, bf = dbb >= t0;
      if (af !== bf) return af ? -1 : 1;
      return af ? da - dbb : dbb - da;
    });
    const box = $("[data-cards]");
    if (!groups.length) { box.innerHTML = `<div class="tb-empty">해당하는 교재가 없습니다</div>`; return; }
    box.innerHTML = groups.map((g) => {
      const b = g[0], sid = String(b.신청ID || b.id);
      const qty = g.reduce((s, x) => s + (Number(x.수량) || 0), 0);
      const bundles = bundlesOf(qty, Number(b.권당페이지수) || 0);
      const isM = String(b.타입 || "").trim().toUpperCase() === "M";
      const done = g.every((x) => x.입고확인);
      const cls = ["tb-card", done ? "is-done" : "", isM ? "is-m" : "", pinned.includes(sid) ? "is-pin" : ""].join(" ");
      return `<div class="${cls}" data-sid="${esc(sid)}">
        <button class="tb-chk" type="button" data-toggle="${esc(sid)}" title="${done ? "입고 확인 취소" : "입고 확인"}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></button>
        <div class="tb-body">
          <div class="tb-title">${esc(b.신청제목 || "(제목 없음)")}</div>
          <div class="tb-sub"><span>${esc(b.강사 || "")}</span><b>ID ${esc(sid)}</b>${b.예상입고일 ? `<span>예정 ${esc(fmtDate(b.예상입고일))}</span>` : ""}${done && b.입고확인일 ? `<span>확인 ${esc(fmtDate(b.입고확인일))}</span>` : ""}</div>
          <div class="tb-badges">
            <span class="badge done">신청 ${qty}권</span>
            ${bundles !== null ? `<span class="badge warn">예상 ${bundles}묶음</span>` : `<span class="badge">묶음수 미계산</span>`}
            ${g.length > 1 ? `<span class="badge">${g.length}개 반</span>` : ""}
            ${isM ? `<span class="badge peri">M타입</span>` : ""}
          </div>
          <input class="input tb-note" placeholder="비고" value="${esc(b.비고 || "")}" data-note="${esc(sid)}">
        </div>
      </div>`;
    }).join("");
  }

  const groupIds = (sid) => all.filter((b) => String(b.신청ID) === sid).map((b) => b.id);
  $("[data-cards]").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-toggle]"); if (!btn) return;
    const sid = btn.dataset.toggle;
    const g = all.filter((b) => String(b.신청ID) === sid);
    const on = !g.every((x) => x.입고확인);
    const dateStr = dotDate(new Date());
    if (on) {
      // 입고 확인: 확인일 기록, 실입고수량이 비어 있으면 신청 수량으로
      const b = writeBatch(db);
      g.forEach((x) => b.set(doc(db, ITEMS, x.id), {
        입고확인: true, 입고확인일: dateStr,
        ...(x.실입고수량 == null ? { 실입고수량: Number(x.수량) || 0 } : {}),
        수정: serverTimestamp(),
      }, { merge: true }));
      try { await b.commit(); } catch (er) { msg(`저장하지 못했습니다 (${er.code || er.message})`, true); }
    } else {
      await patch(g.map((x) => x.id), { 입고확인: false });
    }
  });
  $("[data-cards]").addEventListener("change", (e) => {
    const n = e.target.closest("[data-note]"); if (!n) return;
    patch(groupIds(n.dataset.note), { 비고: n.value });
  });

  // ── 배부현황 (반 단위): 입고 확인된 교재 1줄(신청ID+반)마다 배부 완료·수량·메모 기록 ──
  let distMode = "todo";
  const whoAmI = () => ctx.user?.displayName || ctx.profile?.name || (ctx.user?.email || "").split("@")[0] || "";
  const inQty = (b) => Number(b.실입고수량 ?? b.수량) || 0;
  el.querySelectorAll("[data-dist-mode]").forEach((b) => b.addEventListener("click", () => {
    distMode = b.dataset.distMode;
    el.querySelectorAll("[data-dist-mode]").forEach((x) => x.classList.toggle("on", x === b));
    renderDist();
  }));
  $("[data-dist-dept]").addEventListener("change", renderDist);
  $("[data-dist-q]").addEventListener("input", renderDist);
  let distPending = false;
  function renderDist() {
    // 수량·메모를 입력하는 중이면 다 쓸 때까지 다시 그리지 않음 (입력값이 지워지지 않게)
    if ($("[data-dist-rows]").contains(document.activeElement) && document.activeElement.tagName === "INPUT") { distPending = true; return; }
    distPending = false;
    const got = all.filter((b) => b.입고확인);
    const doneN = got.filter((b) => b.배부완료).length;
    $("[data-dist-sum]").innerHTML = `
      <div><b>${got.length}</b><span>입고 완료</span></div>
      <div class="is-todo"><b>${got.length - doneN}</b><span>입고됐지만 아직 배부 안 됨</span></div>
      <div class="is-ok"><b>${doneN}</b><span>배부 완료</span></div>`;
    const sel = $("[data-dist-dept]"), cur = sel.value;
    sel.innerHTML = `<option value="">학과 전체</option>` + [...new Set(got.map((b) => b.학과).filter(Boolean))].sort().map((d) => `<option>${esc(d)}</option>`).join("");
    sel.value = cur;
    const dept = sel.value, q = $("[data-dist-q]").value.trim().toLowerCase();
    const list = got.filter((b) => {
      if (distMode === "todo" && b.배부완료) return false;
      if (distMode === "done" && !b.배부완료) return false;
      if (dept && b.학과 !== dept) return false;
      if (q && ![b.반이름, b.신청제목, b.강사, b.신청ID, b.반코드].some((v) => String(v || "").toLowerCase().includes(q))) return false;
      return true;
    }).sort((a, b) => String(a.반이름 || a.반코드 || "").localeCompare(String(b.반이름 || b.반코드 || ""), "ko")
      || ((parseDateStr(b.입고확인일) || 0) - (parseDateStr(a.입고확인일) || 0)));
    $("[data-dist-count]").textContent = `${list.length}건`;
    $("[data-dist-rows]").innerHTML = list.length ? list.slice(0, 1500).map((b) => `<tr class="${b.배부완료 ? "is-done" : ""}" data-did="${esc(b.id)}">
      <td><button class="tb-chk" type="button" data-dist-toggle title="${b.배부완료 ? "배부 완료 취소" : "배부 완료"}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></button></td>
      <td>${esc(b.반이름 || b.반코드 || "")}</td><td class="left">${esc(b.신청제목 || "")}</td><td>${esc(b.강사 || "")}</td><td>${esc(b.신청ID)}</td>
      <td>${esc(fmtDate(b.입고확인일))}</td><td>${inQty(b)}</td>
      <td><input type="number" min="0" data-dist-qty value="${b.배부수량 ?? ""}" placeholder="${inQty(b)}"></td>
      <td class="left"><input data-dist-memo value="${esc(b.배부메모 || "")}" placeholder="결석자 미배부 등"></td>
      <td class="tb-dist-who">${b.배부완료 ? `${esc(fmtDate(b.배부일))} · ${esc(b.배부자 || "")}` : ""}</td></tr>`).join("")
      + (list.length > 1500 ? `<tr><td colspan="10" class="muted">앞의 1500건만 표시합니다. 검색으로 좁혀 주세요.</td></tr>` : "")
      : `<tr><td colspan="10" class="muted" style="padding:var(--s6)">${distMode === "todo" ? "배부 안 된 교재가 없습니다" : "해당하는 교재가 없습니다"}</td></tr>`;
  }
  $("[data-dist-rows]").addEventListener("click", (e) => {
    if (!e.target.closest("[data-dist-toggle]")) return;
    const tr = e.target.closest("[data-did]"); const b = all.find((x) => x.id === tr.dataset.did); if (!b) return;
    if (b.배부완료) {
      if (!confirm(`${b.반이름 || b.반코드} · ${b.신청제목}\n배부 완료를 취소할까요?`)) return;
      patch([b.id], { 배부완료: false, 배부일: "", 배부자: "" });
    } else {
      const qv = tr.querySelector("[data-dist-qty]").value;
      patch([b.id], { 배부완료: true, 배부일: dotDate(new Date()), 배부자: whoAmI(), 배부수량: qv === "" ? inQty(b) : Number(qv) });
    }
  });
  $("[data-dist-rows]").addEventListener("focusout", () => setTimeout(() => { if (distPending) renderDist(); }, 0));
  $("[data-dist-rows]").addEventListener("change", (e) => {
    const tr = e.target.closest("[data-did]"); if (!tr) return;
    if (e.target.matches("[data-dist-qty]")) patch([tr.dataset.did], { 배부수량: e.target.value === "" ? null : Number(e.target.value) });
    if (e.target.matches("[data-dist-memo]")) patch([tr.dataset.did], { 배부메모: e.target.value });
  });

  // ── 인수증 ──
  $("[data-rcpt-date]").addEventListener("change", renderReceipt);
  $("[data-rcpt-today]").addEventListener("click", () => { $("[data-rcpt-date]").value = todayYMD; renderReceipt(); });
  $("[data-rcpt-all]").addEventListener("click", () => { $("[data-rcpt-date]").value = ""; renderReceipt(); });

  function receiptList() {
    const f = $("[data-rcpt-date]").value;
    return all.filter((b) => {
      if (!b.입고확인) return false;
      if (!f) return true;
      const d = parseDateStr(b.입고확인일 || "");
      return d && ymd(d) === f;
    });
  }
  function renderReceipt() {
    const list = receiptList();
    const nMan = manual.filter((m) => m.교재명).length;
    $("[data-rcpt-count]").textContent = `${list.length + nMan}건`;
    $("[data-rcpt-rows]").innerHTML = list.length ? list.map((b, i) => {
      const qty = Number(b.수량) || 0, bn = bundlesOf(qty, Number(b.권당페이지수) || 0);
      return `<tr><td>${i + 1}</td><td>${esc(b.신청ID || b.id)}</td><td class="left"><b>${esc(b.신청제목 || "")}</b></td><td>${esc(b.강사 || "")}</td><td>${qty}</td><td>${bn !== null ? bn + "묶음" : "—"}</td>
        <td class="left"><input class="tb-rcpt-note" data-rnote="${esc(b.id)}" value="${esc(b.비고 || "")}" placeholder="—"></td></tr>`;
    }).join("") : `<tr><td colspan="7" class="muted" style="padding:var(--s8)">이 날짜에 입고 확인한 교재가 없습니다</td></tr>`;
  }
  $("[data-rcpt-rows]").addEventListener("change", (e) => {
    const n = e.target.closest("[data-rnote]"); if (n) patch([n.dataset.rnote], { 비고: n.value });
  });

  // 수기 입력
  async function loadManual() {
    try {
      const s = await getDocs(collection(db, MANUAL));
      manual = s.docs.map((d) => ({ key: d.id, ...d.data() }));
    } catch (e) { manual = []; msg(`수기 입력을 읽지 못했습니다 (${e.code})`, true); }
    renderManual(); renderReceipt();
  }
  function renderManual() {
    const rows = manual.length ? manual : [{}, {}, {}];
    $("[data-man-rows]").innerHTML = rows.map((m) => manRow(m)).join("");
  }
  const manRow = (m = {}) => `<tr data-key="${esc(m.key || "")}">
    <td class="left"><input data-f="교재명" value="${esc(m.교재명 || "")}" placeholder="교재명"></td>
    <td><input data-f="강사" value="${esc(m.강사 || "")}" placeholder="강사"></td>
    <td><input data-f="수량" type="number" value="${m.수량 ?? ""}" placeholder="0"></td>
    <td><input data-f="묶음수" type="number" value="${m.묶음수 ?? ""}" placeholder="0"></td>
    <td class="left"><input data-f="비고" value="${esc(m.비고 || "")}" placeholder="비고"></td>
    <td><button class="tb-del" type="button" data-man-del title="행 삭제">✕</button></td></tr>`;
  $("[data-man-add]").addEventListener("click", () => $("[data-man-rows]").insertAdjacentHTML("beforeend", manRow()));
  $("[data-man-rows]").addEventListener("click", (e) => { if (e.target.closest("[data-man-del]")) e.target.closest("tr").remove(); });
  $("[data-man-save]").addEventListener("click", async () => {
    const rows = [...el.querySelectorAll("[data-man-rows] tr")].map((tr) => {
      const g = (f) => tr.querySelector(`[data-f="${f}"]`).value.trim();
      return { 교재명: g("교재명"), 강사: g("강사"), 수량: parseInt(g("수량")) || 0, 묶음수: parseInt(g("묶음수")) || 0, 비고: g("비고") };
    }).filter((r) => r.교재명);
    try {
      // 목록 통째 교체: 기존 문서 삭제 후 새로 씀
      const old = await getDocs(collection(db, MANUAL));
      const b = writeBatch(db);
      old.docs.forEach((d) => b.delete(d.ref));
      rows.forEach((r) => b.set(doc(collection(db, MANUAL)), { ...r, 저장: serverTimestamp(), 저장자: ctx.profile.email }));
      await b.commit();
      msg(`수기 입력 ${rows.length}건 저장했습니다.`);
      await loadManual();
    } catch (e) { msg(`수기 입력을 저장하지 못했습니다 (${e.code || e.message})`, true); }
  });

  $("[data-rcpt-print]").addEventListener("click", () => {
    const f = $("[data-rcpt-date]").value;
    const title = f ? `${f.slice(0, 4)}년 ${+f.slice(5, 7)}월 ${+f.slice(8, 10)}일` : "전체 기간";
    const list = receiptList();
    const man = manual.filter((m) => m.교재명);
    const rows = list.map((b, i) => { const q = Number(b.수량) || 0, bn = bundlesOf(q, Number(b.권당페이지수) || 0);
      return `<tr><td>${i + 1}</td><td>${esc(b.신청ID || "")}</td><td class="l">${esc(b.신청제목 || "")}</td><td>${esc(b.강사 || "")}</td><td>${q}</td><td>${bn !== null ? bn + "묶음" : "—"}</td><td class="l">${esc(b.비고 || "")}</td></tr>`; }).join("")
      + man.map((m, i) => `<tr><td>${list.length + i + 1}</td><td>수기</td><td class="l">${esc(m.교재명)}</td><td>${esc(m.강사 || "")}</td><td>${m.수량 || ""}</td><td>${m.묶음수 ? m.묶음수 + "묶음" : "—"}</td><td class="l">${esc(m.비고 || "")}</td></tr>`).join("");
    const w = window.open("", "_blank");
    if (!w) return msg("팝업이 막혀 인쇄 창을 열지 못했습니다. 팝업을 허용해 주세요.", true);
    w.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>교재 입고 인수증 ${esc(title)}</title>
      <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css">
      <style>body{font-family:Pretendard,sans-serif;color:#231F20;margin:16mm 14mm;font-size:11pt} h1{font-size:18pt;margin:0 0 4px} .sub{color:#7A7476;margin-bottom:12px}
      table{width:100%;border-collapse:collapse;font-size:10pt} th,td{border:1px solid #cfcfcf;padding:5px 6px;text-align:center} th{background:#ECFAFB;color:#115E66;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      td.l{text-align:left} .sign{margin-top:18mm;display:flex;gap:16mm;justify-content:flex-end} .sign div{border-top:1px solid #231F20;width:45mm;text-align:center;padding-top:4px;font-size:10pt}</style></head>
      <body><h1>교재 입고 내역 (인수증)</h1><div class="sub">${esc(title)} · ${list.length + man.length}건 · 강남대성기숙 QUETTA</div>
      <table><thead><tr><th>NO.</th><th>신청ID</th><th>교재명</th><th>강사</th><th>신청</th><th>묶음수</th><th>비고</th></tr></thead><tbody>${rows || `<tr><td colspan="7">내역 없음</td></tr>`}</tbody></table>
      <div class="sign"><div>인계자</div><div>인수자</div></div>
      <script>window.onload=()=>{window.print();}<\/script></body></html>`);
    w.document.close();
  });

  // ── DSA ──
  $("[data-dsa-date]").addEventListener("change", async (e) => {
    dsaLastDate = e.target.value;
    try { await setDoc(doc(db, ...META), { lastUploadDate: dsaLastDate, 수정: serverTimestamp() }, { merge: true }); }
    catch (er) { msg(`저장하지 못했습니다 (${er.code})`, true); }
    renderDSA();
  });
  function dsaList() {
    const last = dsaLastDate ? new Date(dsaLastDate) : null;
    return all.filter((b) => {
      if (!b.입고확인) return false;
      if (!last) return true;
      const d = parseDateStr(b.입고확인일 || b.입고날짜 || "");
      return d && d > last;
    });
  }
  const dsaRow = (b) => ({
    ...dsaTerm(b), 계열: b.계열 || "", 반코드: b.반코드 || "", 반이름: b.반이름 || "", 학과: b.학과 || "", 강사: b.강사 || "",
    과목코드: b.과목코드 || "", 과목명: b.과목 || "", 원고ID: b.원고ID || "", 신청IDX: b.신청ID || b.id || "", 신청제목: b.신청제목 || "",
    수량: b.수량 || "", 타입: b.타입 || "", 입고일: fmtDate(b.입고확인일 || ""), 입고확인일: fmtDate(b.입고확인일),
    강의예정일: fmtDate(b.강의예정일 || ""), 교재사용기한: fmtDate(b.교재사용기한 || ""),
  });
  function renderDSA() {
    const list = dsaList();
    $("[data-dsa-label]").textContent = dsaLastDate ? `${dsaLastDate} 이후 입고 확인한 교재만 표시` : "날짜를 정하면 그 이후 입고 확인한 교재만 표시합니다";
    $("[data-dsa-count]").textContent = `${list.length}건`;
    $("[data-dsa-rows]").innerHTML = list.length
      ? list.map((b) => { const r = dsaRow(b); return `<tr>${DSA_COLS.map((c) => `<td>${esc(r[c])}</td>`).join("")}</tr>`; }).join("")
      : `<tr><td colspan="${DSA_COLS.length}" class="muted" style="padding:var(--s8)">${dsaLastDate ? "이후 입고 확인한 교재가 없습니다" : "입고 확인한 교재가 없습니다"}</td></tr>`;
  }
  $("[data-dsa-xlsx]").addEventListener("click", async () => {
    const list = dsaList();
    if (!list.length) return msg("내려받을 교재가 없습니다.", true);
    await loadScript("XLSX", XLSX_URL);
    const ws = XLSX.utils.json_to_sheet(list.map(dsaRow), { header: DSA_COLS });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "DSA업로드");
    const t = new Date();
    XLSX.writeFile(wb, `교재DSA업로드_${t.getFullYear()}.${t.getMonth() + 1}.${t.getDate()}.xlsx`);
  });

  // ── 전체 목록 ──
  $("[data-raw-q]").addEventListener("input", renderRaw);
  $("[data-raw-status]").addEventListener("change", renderRaw);
  function renderRaw() {
    const q = $("[data-raw-q]").value.trim().toLowerCase();
    const st = $("[data-raw-status]").value;
    const list = all.filter((b) => {
      if (q && !(b.신청제목 || "").toLowerCase().includes(q) && !(b.강사 || "").toLowerCase().includes(q) && !String(b.신청ID || "").includes(q)) return false;
      if (st === "true" && !b.입고확인) return false;
      if (st === "false" && b.입고확인) return false;
      return true;
    }).sort((a, b) => Number(b.신청ID) - Number(a.신청ID));
    $("[data-raw-count]").textContent = `${list.length}건`;
    $("[data-raw-rows]").innerHTML = list.slice(0, 1500).map((b) => `<tr class="${b.입고확인 ? "is-done" : ""}">${RAW_COLS.map(([, f]) =>
      `<td class="${f === "신청제목" ? "left" : ""}">${esc(f === "입고확인일" ? fmtDate(b[f]) : b[f] ?? "")}</td>`).join("")}
      <td><span class="badge ${b.입고확인 ? "done" : ""}">${b.입고확인 ? "입고 완료" : "미입고"}</span></td></tr>`).join("")
      + (list.length > 1500 ? `<tr><td colspan="${RAW_COLS.length + 1}" class="muted">앞의 1500건만 표시합니다. 검색으로 좁혀 주세요.</td></tr>` : "");
  }

  // ── 목록 리뉴: 강의예정일이 고른 날짜보다 앞선 교재를 지움 ──
  //   지운 키는 textbook_meta/removed {keys:{키: 지운날}} 에 남겨 파피 동기화·파일 갱신이 다시 넣지 않게 함
  let renewList = [];
  function renewTargets() {
    const v = $("[data-renew-date]").value; if (!v) return null;
    const cut = new Date(v + "T00:00:00");
    let noDate = 0;
    const list = all.filter((b) => {
      const d = parseDateStr(b.강의예정일 || "");
      if (!d) { noDate++; return false; }
      return d < cut;
    }).sort((a, b) => (parseDateStr(a.강의예정일) - parseDateStr(b.강의예정일)) || String(a.신청ID).localeCompare(String(b.신청ID)));
    return { list, noDate, cut: v };
  }
  function renderRenew() {
    const t = renewTargets();
    renewList = t ? t.list : [];
    $("[data-renew-run]").disabled = !renewList.length;
    $("[data-renew-run]").innerHTML = `<i data-lucide="trash-2"></i>목록 리뉴${renewList.length ? ` (${renewList.length}건 지우기)` : ""}`;
    window.lucide?.createIcons();
    if (!t) { $("[data-renew-msg]").textContent = "날짜를 고르고 '대상 보기'를 누르세요."; $("[data-renew-wrap]").hidden = true; return; }
    const pend = renewList.filter((b) => !b.입고확인).length;
    $("[data-renew-msg]").textContent = `지울 교재 ${renewList.length}건 (그중 미입고 ${pend}건) · 남는 교재 ${all.length - renewList.length}건`
      + (t.noDate ? ` · 강의예정일 없는 ${t.noDate}건은 그대로 둠` : "");
    $("[data-renew-count]").textContent = `${renewList.length}건`;
    $("[data-renew-wrap]").hidden = !renewList.length;
    $("[data-renew-rows]").innerHTML = renewList.slice(0, 500).map((b) => `<tr class="${b.입고확인 ? "is-done" : ""}">
      <td>${esc(b.신청ID)}</td><td class="left">${esc(b.신청제목)}</td><td>${esc(b.강사)}</td><td>${esc(b.반이름)}</td>
      <td>${esc(fmtDate(b.강의예정일))}</td><td>${esc(fmtDate(b.교재사용기한))}</td>
      <td><span class="badge ${b.입고확인 ? "done" : ""}">${b.입고확인 ? "입고 완료" : "미입고"}</span></td></tr>`).join("")
      + (renewList.length > 500 ? `<tr><td colspan="7" class="muted">앞의 500건만 표시합니다. 지울 때는 ${renewList.length}건 모두 지웁니다.</td></tr>` : "");
  }
  $("[data-renew-preview]").addEventListener("click", renderRenew);
  $("[data-renew-date]").addEventListener("change", renderRenew);
  function backupCsv(list, cut) {
    const cols = ["id", ...RAW_COLS.map(([, f]) => f), "입고확인", "비고", "실입고수량"];
    const cell = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = "﻿" + [cols.join(","), ...list.map((b) => cols.map((c) => cell(c === "id" ? b.id : b[c])).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `교재목록리뉴_백업_${cut}전_${todayYMD}.csv`;
    document.body.append(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }
  $("[data-renew-run]").addEventListener("click", async () => {
    const t = renewTargets(); if (!t || !t.list.length) return;
    const list = t.list;
    if (!confirm(`강의예정일이 ${t.cut} 보다 앞선 교재 ${list.length}건을 QSA 목록에서 완전히 지웁니다.\n입고 확인·비고 기록도 함께 지워지며 되돌릴 수 없습니다 (지울 목록은 CSV로 먼저 저장됩니다).\n파피 동기화는 이 교재들을 다시 넣지 않습니다. 진행할까요?`)) return;
    $("[data-renew-run]").disabled = true;
    backupCsv(list, t.cut);
    const stamp = todayYMD;
    try {
      for (let i = 0; i < list.length; i += 400) {
        const part = list.slice(i, i + 400);
        const b = writeBatch(db);
        b.set(doc(db, ...REMOVED), { keys: Object.fromEntries(part.map((x) => [x.id, stamp])), 수정: serverTimestamp() }, { merge: true });
        part.forEach((x) => b.delete(doc(db, ITEMS, x.id)));
        await b.commit();
        $("[data-renew-msg]").textContent = `지우는 중… ${Math.min(i + 400, list.length)} / ${list.length}`;
      }
      $("[data-renew-msg]").textContent = `완료: ${list.length}건을 지웠습니다. 백업 CSV가 다운로드 폴더에 저장됐습니다.`;
      $("[data-renew-wrap]").hidden = true; $("[data-renew-count]").textContent = "";
    } catch (e) {
      $("[data-renew-msg]").textContent = `지우는 중 오류 (${e.code || e.message}). 다시 누르면 남은 것만 이어서 지웁니다.`;
      $("[data-renew-run]").disabled = false;
    }
  });

  // ── 목록 갱신 (파일) ──
  let upRows = null;
  $("[data-up-file]").addEventListener("change", async (e) => {
    const f = e.target.files[0]; upRows = null; $("[data-up-run]").disabled = true;
    if (!f) return;
    try {
      if (/\.xlsx?$/i.test(f.name)) {
        await loadScript("XLSX", XLSX_URL);
        const wb = XLSX.read(await f.arrayBuffer(), { type: "array", cellDates: true });
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { raw: false, dateNF: "yyyy-mm-dd" });
        upRows = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim(), v])));
      } else {
        await loadScript("Papa", PAPA_URL);
        upRows = await new Promise((res) => Papa.parse(f, { header: true, skipEmptyLines: true, complete: (r) => res(r.data) }));
      }
      $("[data-up-msg]").textContent = `${f.name} · ${upRows.length}행을 읽었습니다.`;
      $("[data-up-run]").disabled = false;
    } catch (er) { $("[data-up-msg]").textContent = `파일을 읽지 못했습니다: ${er.message}`; }
  });
  $("[data-up-run]").addEventListener("click", async () => {
    if (!upRows) return;
    if (!confirm(`${upRows.length}행으로 교재 목록을 갱신합니다. 입고 확인·비고·권당페이지수는 그대로 지켜집니다. 진행할까요?`)) return;
    $("[data-up-run]").disabled = true;
    const byId = new Map(all.map((b) => [b.id, b]));
    let removed = {};
    try { const r = await getDoc(doc(db, ...REMOVED)); removed = (r.exists() && r.data().keys) || {}; } catch (e) { /* 무시 */ }
    let skipped = 0;
    let man = {};
    try { (await getDocs(collection(db, MANUAL))).forEach((d) => { const v = d.data(); if (v.신청ID) man[String(v.신청ID)] = v; }); } catch (e) { /* 무시 */ }
    const ops = [];
    for (const row of upRows) {
      const sid = String(row["신청ID"] || row["신청id"] || "").trim(); if (!sid) continue;
      const rc = row["반 코드"] || row["반코드"] || "";
      const id = keyOf(sid, rc);
      if (removed[id]) { skipped++; continue; }   // 목록 리뉴로 지운 교재는 다시 넣지 않음
      const exact = byId.get(id), orphan = id !== sid ? byId.get(sid) : null;
      const keep = exact || (orphan && orphan.입고확인 ? orphan : null);
      const data = {
        신청ID: sid, 신청제목: row["신청제목"] || "", 강사: row["강사"] || "", 학과: row["학과"] || "",
        반이름: row["반 이름"] || row["반이름"] || "", 반코드: rc, 계열: row["계열"] || row["시즌"] || "",
        과목: row["과목"] || "", 과목코드: row["과목코드"] || "", 원고ID: row["원고IDX"] || row["원고ID"] || row["원고Idx"] || "",
        수량: parseInt(row["수량"]) || 0, 타입: row["타입"] || "", 예상입고일: row["예상입고일"] || "", 강의예정일: row["강의예정일"] || "",
        교재사용기한: row["교재사용기한"] || "", 입고날짜: row["입고 날짜"] || "", 입고여부: row["입고 여부"] || "",
        권당페이지수: parseInt(row["권당페이지수"]) || exact?.권당페이지수 || orphan?.권당페이지수 || 0,
      };
      if (keep) {
        for (const k of ["입고확인", "입고확인일", "실입고수량", "부족수량", "비고"]) if (keep[k] !== undefined) data[k] = keep[k] ?? null;
      } else {
        data.입고확인 = String(row["입고 여부"] || "").trim().toLowerCase() === "true" || !!man[sid];
        data.입고확인일 = man[sid]?.입고확인일 || String(row["입고확인일"] || "").trim();
      }
      ops.push(["set", id, data]);
      if (orphan) ops.push(["del", sid]);
    }
    try {
      for (let i = 0; i < ops.length; i += 400) {
        const b = writeBatch(db);
        ops.slice(i, i + 400).forEach(([t, id, d]) => t === "set" ? b.set(doc(db, ITEMS, id), { ...d, 수정: serverTimestamp() }, { merge: true }) : b.delete(doc(db, ITEMS, id)));
        await b.commit();
        $("[data-up-msg]").textContent = `갱신 중… ${Math.min(i + 400, ops.length)} / ${ops.length}`;
      }
      $("[data-up-msg]").textContent = `완료: ${ops.filter((o) => o[0] === "set").length}건 갱신, 옛 키 ${ops.filter((o) => o[0] === "del").length}건 정리${skipped ? `, 목록 리뉴로 지운 교재 ${skipped}건 건너뜀` : ""}.`;
    } catch (e) { $("[data-up-msg]").textContent = `갱신 중 오류 (${e.code || e.message}). 다시 실행하면 이어서 덮어씁니다.`; }
    $("[data-up-run]").disabled = false;
  });

  // ── 입고 여부 일괄 처리 ──
  let bulkRows = null;
  $("[data-bulk-file]").addEventListener("change", async (e) => {
    const f = e.target.files[0]; bulkRows = null; $("[data-bulk-run]").disabled = true; if (!f) return;
    await loadScript("Papa", PAPA_URL);
    const rows = await new Promise((res) => Papa.parse(f, { header: true, skipEmptyLines: true, complete: (r) => res(r.data) }));
    bulkRows = rows.filter((r) => String(r["입고 여부"] || r["입고여부"] || "").trim().toLowerCase() === "true");
    $("[data-bulk-msg]").textContent = `입고 여부 = True ${bulkRows.length}건`;
    $("[data-bulk-run]").disabled = !bulkRows.length;
  });
  $("[data-bulk-run]").addEventListener("click", async () => {
    if (!bulkRows?.length || !confirm(`${bulkRows.length}건을 입고 완료로 처리할까요?`)) return;
    $("[data-bulk-run]").disabled = true;
    try {
      for (let i = 0; i < bulkRows.length; i += 400) {
        const b = writeBatch(db);
        bulkRows.slice(i, i + 400).forEach((r) => {
          const sid = String(r["신청ID"] || "").trim(); if (!sid) return;
          const id = keyOf(sid, r["반 코드"] || r["반코드"] || "");
          const cur = all.find((x) => x.id === id);
          b.set(doc(db, ITEMS, id), { 입고확인: true, 입고확인일: String(r["입고확인일"] || "").trim(),
            ...(cur?.실입고수량 == null ? { 실입고수량: parseInt(r["수량"]) || 0 } : {}), 수정: serverTimestamp() }, { merge: true });
        });
        await b.commit();
      }
      $("[data-bulk-msg]").textContent = `${bulkRows.length}건 완료 처리했습니다.`;
    } catch (e) { $("[data-bulk-msg]").textContent = `처리 중 오류 (${e.code || e.message})`; }
  });
}
