// 수업운영 › 교재 입고 › 배부현황
//  · 입고 확인된 교재(textbook_items, 1줄 = 신청ID+반)마다 반 단위 배부 완료·배부 수량·메모를 기록
//  · 권한: 관리자, 'textbook'(교재 입고 전체) 또는 'textbook-dist'(배부현황만, CM용)
//    'textbook-dist' 는 교재를 읽고 배부 칸(배부완료·배부일·배부자·배부수량·배부메모)만 고칠 수 있음 (보안 규칙)
//  · 학생별 배부: textbook_stocklog (out = 학생에게 나감, in = 재고 들어옴)
//      - 지급: 학번 스캔 → 오늘 과목 변경 기록(subject_changes, 바코드 PC 수집기가 1분마다 DSA '금일 수정 이력'에서 올림)
//              → 바뀐 수업 선생님 교재(사용기한 임박순, 재고 = 입고합 − 지급합) → 지급 −1. 선생님 직접 선택도 가능
//      - 재고 관리: +입고, 재고조사 엑셀 양식 내려받기/올리기(현재고를 엑셀 값으로 보정)
//      - 입출고 기록: 조회·검색·취소(삭제)
//  · 주차별 현황: 선생님 × 주차(월~금) 표. 배부일(배부 완료) → 배부예정일(날짜만 옮김) → 강의예정일 순으로 주차를 정함
//    교재(신청ID)를 누르면 배부일을 골라 '배부 완료'(그 교재의 입고된 반 전부) 또는 '날짜만 옮기기'
//  · 선생님 부제: textbook_meta/teacherOrder { 학과: [{ name, sub }] } (교재 입고 권한만 수정). 선생님 순서는 항상 가나다순
//  · 배부현황 안의 화면은 위쪽 탭으로 늘려 갑니다 (PAGES 에 추가)
import {
  collection, doc, onSnapshot, writeBatch, serverTimestamp, addDoc, deleteDoc, setDoc, query, where,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { ACCESS_REQUEST_URL } from "../core/config.js";
import { watchItems } from "../core/tb-items.js";

const ITEMS = "textbook_items";
const LOG = "textbook_stocklog";   // 입출고 기록 (type out = 학생 배부, in = 재고 입고). 원본 RTDB inv_textbook_stocklog 에서 옮겨옴
const PAGES = [
  ["class", "반별 배부"],
  ["week", "주차별 현황"],
  ["student", "학생별 배부"],
  ["teachers", "선생님 부제", "full"],   // full: 교재 입고 전체 권한(또는 관리자)만
];
const ORDER = ["textbook_meta", "teacherOrder"];
const CHANGES = "subject_changes";                       // 바코드 PC 수집기가 올리는 과목 변경 기록 (오늘 것만 읽음)
const CHANGES_META = ["subject_changes_meta", "status"];   // 수집기 마지막 실행 시각·오류
const XLSX_URL = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
function loadScript(globalName, src) {
  if (window[globalName]) return Promise.resolve();
  return new Promise((res, rej) => { const t = document.createElement("script"); t.src = src; t.onload = res; t.onerror = () => rej(new Error("스크립트를 불러오지 못했습니다")); document.head.append(t); });
}
// 파피 신청제목 앞의 '강사명 - ' 떼기 (기존 교재 스테이션과 같은 규칙)
const cleanTitle = (raw) => String(raw || "").replace(/^[가-힣]{2,4}(\s*,\s*[가-힣]{2,4})*\s*[-–]\s*/, "").replace(/\s{2,}/g, " ").trim();
const DEPT_ORDER = ["국어", "수학", "영어", "탐구", "사탐", "과탐", "논술"];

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
const ymdOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
// 주차: 월요일 시작, 그 주 목요일이 속한 달의 n주차 (예: 11.30~12.4 → 12월 1주차)
function weekInfo(d) {
  const mon = mondayOf(d), thu = addDays(mon, 3), fri = addDays(mon, 4);
  const n = Math.floor((thu.getDate() - 1) / 7) + 1;
  return { key: ymdOf(mon), month: `${thu.getFullYear()}-${String(thu.getMonth() + 1).padStart(2, "0")}`,
    label: `${thu.getMonth() + 1}월 ${n}주차`, range: `${mon.getMonth() + 1}.${mon.getDate()} ~ ${fri.getMonth() + 1}.${fri.getDate()}` };
}
function weeksOfMonth(ym) {
  const [y, m] = ym.split("-").map(Number);
  const out = []; let mon = mondayOf(new Date(y, m - 1, 1));
  for (let i = 0; i < 7; i++, mon = addDays(mon, 7)) { const w = weekInfo(mon); if (w.month === ym) out.push(w); }
  return out;
}
const deptRank = (d) => { const i = DEPT_ORDER.indexOf(d); return i < 0 ? 99 : i; };

export async function mount(el, ctx) {
  const { db } = ctx;
  let all = [];
  let page = PAGES[0][0];
  let distMode = "todo";
  let distPending = false;
  const whoAmI = () => ctx.profile?.name || ctx.user?.displayName || (ctx.user?.email || "").split("@")[0] || "";
  const inQty = (b) => Number(b.실입고수량 ?? b.수량) || 0;
  const myEmail = (ctx.profile?.email || ctx.user?.email || "").toLowerCase();
  const fullTextbook = ctx.profile?.role === "admin" || (ctx.profile?.menus || []).includes("textbook");
  const pages = PAGES.filter((p) => p[2] !== "full" || fullTextbook);
  const todayDot = () => dotDate(new Date());

  el.innerHTML = `
    <section class="card">
      <div class="card-head dark"><h2>배부현황</h2><span class="td-stat" data-stat>불러오는 중…</span></div>
      <div class="card-body td-tabs-body">
        <div class="seg" role="tablist">
          ${pages.map(([k, l], i) => `<button type="button" data-page="${k}" class="${i ? "" : "on"}">${l}</button>`).join("")}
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
            <button type="button" data-mode="today">오늘 배부</button>
            <button type="button" data-mode="done">배부 완료</button>
            <button type="button" data-mode="all">전체</button>
          </div>
          <select class="select" data-dept aria-label="학과"><option value="">학과 전체</option></select>
          <input class="input" data-q placeholder="반 이름·교재명·강사·신청ID 검색" style="flex:1;min-width:220px">
          <span class="muted" data-count style="font-size:13px"></span>
        </div>
        <p class="muted" style="font-size:12px;margin-top:var(--s2)">입고 확인된 교재만 나옵니다. 반에 나눠준 뒤 체크하면 배부일과 체크한 사람이 자동으로 남습니다. 배부 수량은 비워 두면 입고 수량으로 기록됩니다.</p>
        <div class="table-wrap" style="margin-top:var(--s3);max-height:62vh;overflow:auto">
          <table class="table td-table"><thead><tr><th style="width:56px">배부</th><th>반 이름</th><th class="left">교재명</th><th>강사</th><th>신청ID</th><th>강의예정일</th><th>입고일</th><th style="width:76px">입고 수량</th><th style="width:84px">배부 수량</th><th class="left" style="width:22%">메모</th><th>배부일 · 배부자</th></tr></thead>
          <tbody data-rows></tbody></table>
        </div>
      </div>
    </section>

    <section class="card" data-panel="week" hidden>
      <div class="card-body">
        <div class="filters">
          <select class="select" data-w-month aria-label="월"></select>
          <select class="select" data-w-dept aria-label="학과"><option value="">학과 전체</option></select>
          <input class="input" data-w-q placeholder="교재명·강사·반 검색" style="flex:1;min-width:220px">
          <button class="btn btn-line" type="button" data-w-csv><i data-lucide="file-down"></i>엑셀(CSV)</button>
        </div>
        <p class="td-legend">강의예정일 기준으로 주차에 놓이고, 교재를 누르면 배부 완료·날짜를 바꿀 수 있습니다.
          <span class="w-done">진하게</span> 전 반 배부 · <span class="w-part">노랑</span> 일부 반 배부 · <span class="w-pre">회색</span> 입고 전 · <span class="w-moved">✎</span> 강의예정일과 다른 주에 배부(또는 날짜 옮김)</p>
        <div class="table-wrap td-board-wrap"><table class="table td-board" data-w-table></table></div>
      </div>
    </section>

    <section class="card" data-panel="teachers" hidden>
      <div class="card-head"><h2>선생님 부제 (주차별 현황)</h2></div>
      <div class="card-body">
        <p class="muted" style="font-size:13px;line-height:1.7">주차별 현황 표에 나오는 선생님 줄의 <b>부제</b>(예: Crux 문학)를 정합니다. 선생님은 가나다순으로 나옵니다.<br>선생님 목록은 교재의 학과·강사로 자동으로 만들어지고, 부제는 입력하면 바로 저장됩니다.</p>
        <div class="filters" style="margin-top:var(--s3)"><select class="select" data-t-dept aria-label="학과"></select><span class="muted" data-t-msg style="font-size:13px"></span></div>
        <div class="td-tlist" data-t-list></div>
      </div>
    </section>

    <dialog class="td-dlg" data-dlg>
      <form method="dialog" data-dlg-form>
        <h3 data-dlg-title></h3>
        <p class="muted" data-dlg-sub></p>
        <div class="td-dlg-grid">
          <label class="td-f"><span>강의예정일 (자동 배정 기준)</span><input class="input" data-dlg-lec readonly></label>
          <label class="td-f"><span data-dlg-dlabel>배부일</span><input class="input" type="date" data-dlg-date required></label>
        </div>
        <p class="td-dlg-week" data-dlg-week></p>
        <p class="muted" data-dlg-state></p>
        <div class="td-dlg-act">
          <button class="btn btn-line" type="button" data-dlg-cancel>취소</button>
          <button class="btn btn-line" type="button" data-dlg-undo hidden>배부 취소</button>
          <button class="btn btn-line" type="button" data-dlg-move>날짜만 옮기기</button>
          <button class="btn" type="button" data-dlg-done>배부 완료</button>
        </div>
      </form>
    </dialog>

    <section class="card" data-panel="student" hidden>
      <div class="card-body td-tabs-body">
        <div class="seg">
          <button type="button" data-sub="give" class="on">지급</button>
          <button type="button" data-sub="stock">재고 관리</button>
          <button type="button" data-sub="log">입출고 기록</button>
        </div>
        <span class="muted td-helper" data-helper>과목 변경 수집 상태 확인 중…</span>
        <label class="muted" style="font-size:13px" title="평소엔 오늘. 테스트할 때 지난 날짜를 고르면 그날 과목 변경으로 찾습니다">변경 기준일 <input type="date" data-ch-day style="font-size:13px"></label>
        <span style="flex:1"></span>
        <span class="muted" style="font-size:13px" data-today-out></span>
      </div>
    </section>

    <section class="card" data-panel="student" data-subp="give" hidden>
      <div class="card-head"><h2>학번 스캔</h2></div>
      <div class="card-body">
        <input class="input td-scan" data-scan placeholder="학번 바코드 스캔 또는 입력 후 Enter" autocomplete="off">
        <p class="muted td-scan-stat" data-scan-stat></p>
        <div class="filters" style="margin-top:var(--s2)">
          <span class="muted" style="font-size:13px">바뀐 수업이 안 보이거나 다른 교재가 필요하면 선생님을 직접 고르세요</span>
          <select class="select" data-pick-t aria-label="선생님 직접 고르기"><option value="">선생님 직접 고르기</option></select>
        </div>
        <div class="td-tcards" data-tcards></div>
      </div>
    </section>

    <section class="card" data-panel="student" data-subp="stock" hidden>
      <div class="card-head"><h2>재고 관리</h2><span class="muted" data-inv-count></span></div>
      <div class="card-body">
        <p class="muted" style="font-size:13px;line-height:1.7">입고 확인된 교재마다 <b>현재 재고 = 입고합 − 지급합</b>입니다.
          <b>입고합</b> = 입고확인 수량 + [+입고]·재고조사 보정 · <b>지급합</b> = 반별 배부 수량 + 학생 지급 (숫자에 마우스를 올리면 내역이 보입니다).<br>
          입고확인 뒤에 따로 더 들어온 수량만 [+입고]로 기록하세요.<br>
          재고조사 때는 양식을 내려받아 <b>현재 남은 수량</b>을 적어 올리면, 차이만큼 '재고조사 보정' 입고 기록이 남아 현재고가 엑셀 값으로 맞춰집니다.</p>
        <div class="filters" style="margin-top:var(--s3)">
          <input class="input" data-inv-q placeholder="ID·교재명·선생님·반 검색" style="flex:1;min-width:220px">
          <button class="btn btn-line" type="button" data-tmpl><i data-lucide="file-down"></i>양식 내려받기</button>
          <label class="btn btn-line" style="cursor:pointer"><i data-lucide="file-up"></i>엑셀 올리기<input type="file" data-xlsx accept=".xlsx,.xls,.csv" hidden></label>
        </div>
        <div data-upl style="margin-top:var(--s2);font-size:13px"></div>
        <div class="table-wrap" style="margin-top:var(--s3);max-height:60vh;overflow:auto">
          <table class="table"><thead><tr><th>ID</th><th>선생님</th><th class="left">교재명</th><th>반</th><th>사용기한</th><th>입고 수량</th><th>입고합</th><th>지급합</th><th>현재</th><th></th></tr></thead><tbody data-inv-rows></tbody></table>
        </div>
      </div>
    </section>

    <section class="card" data-panel="student" data-subp="give" hidden>
      <div class="card-head"><h2>직접 입력 (여러 명·여러 권)</h2></div>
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

    <section class="card" data-panel="student" data-subp="log" hidden>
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
      .td-helper { font-size: 13px; font-weight: 600; }
      .td-helper.on { color: var(--teal-ink); }
      .td-helper.off { color: #C2410C; }
      .td-scan { width: 100%; font-size: 26px; font-weight: 800; text-align: center; letter-spacing: 2px; padding: 14px; }
      .td-scan-stat { margin-top: var(--s2); font-size: 14px; text-align: center; min-height: 20px; }
      .td-tcards { display: flex; flex-direction: column; gap: var(--s3); margin-top: var(--s4); }
      .td-tcard { border: 1px solid var(--line); border-radius: var(--r-sm); background: rgba(255,255,255,.75); overflow: hidden; }
      .td-tcard-h { width: 100%; display: flex; align-items: center; gap: var(--s2); padding: var(--s3) var(--s4); border: 0; background: transparent; font: inherit; cursor: pointer; text-align: left; }
      .td-tcard-h:hover { background: rgba(26,165,175,.06); }
      .td-subj { font-size: 12px; font-weight: 700; color: var(--teal-ink); background: rgba(26,165,175,.12); padding: 3px 10px; border-radius: 999px; }
      .td-tcard-h b { font-size: 17px; color: var(--ink); }
      .td-tcard-h .chev { margin-left: auto; font-size: 12px; color: var(--ink-3); }
      .td-tcard-body { border-top: 1px solid var(--line); padding: var(--s2) var(--s4) var(--s3); }
      .td-brow { display: flex; align-items: center; gap: var(--s3); padding: var(--s2) 0; border-bottom: 1px solid var(--line); }
      .td-brow:last-child { border-bottom: 0; }
      .td-brow.is-exp { opacity: .5; }
      .td-brow .t { flex: 1; min-width: 0; }
      .td-brow .t b { display: block; font-size: 14px; color: var(--ink); }
      .td-brow .t small { font-size: 12px; color: var(--ink-3); }
      .td-due { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 999px; margin-right: 4px; }
      .td-due.exp { background: rgba(220,38,38,.1); color: var(--danger); }
      .td-due.soon { background: rgba(255,184,0,.18); color: #9A5B00; }
      .td-due.ok { background: rgba(26,165,175,.1); color: var(--teal-ink); }
      .td-due.none { background: rgba(35,31,32,.06); color: var(--ink-3); }
      .td-stock { font-size: 13px; color: var(--ink-3); white-space: nowrap; }
      .td-stock b { font-size: 18px; color: var(--teal-ink); }
      .td-stock.zero b { color: var(--danger); }
      .td-legend { font-size: 12px; color: var(--ink-3); margin-top: var(--s2); }
      .td-legend span { font-weight: 700; }
      .td-board-wrap { margin-top: var(--s3); max-height: 66vh; overflow: auto; }
      .td-board th, .td-board td { vertical-align: top; text-align: left; }
      .td-board th small { display: block; font-weight: 500; opacity: .8; }
      .td-board td.td-dept { background: rgba(26,165,175,.08); font-weight: 700; color: var(--teal-ink); }
      .td-board td.td-tname { white-space: nowrap; font-weight: 700; color: var(--ink); width: 150px; }
      .td-board td.td-tname small { display: block; font-weight: 600; color: #C2410C; font-size: 11px; }
      .td-wi { display: block; text-align: left; border: 0; background: transparent; font: inherit; font-size: 13px; color: var(--ink); padding: 3px 6px; margin: 1px -6px; border-radius: 6px; cursor: pointer; }
      .td-wi:hover { background: rgba(26,165,175,.1); }
      .td-wi.w-done, .w-done { color: var(--teal-ink); font-weight: 700; }
      .td-wi.w-part { background: rgba(255,184,0,.18); }
      .w-part { color: #9A5B00; }
      .td-wi.w-pre, .w-pre { color: var(--ink-3); }
      .w-moved, .td-wi .mv { color: #C2410C; font-size: 11px; }
      .td-dlg { border: 0; border-radius: 16px; padding: var(--s5); width: min(520px, 92vw); box-shadow: 0 20px 60px rgba(35,31,32,.25); }
      .td-dlg::backdrop { background: rgba(35,31,32,.35); }
      .td-dlg h3 { margin: 0; font-size: 18px; }
      .td-dlg-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s3); margin-top: var(--s4); }
      .td-dlg-week { font-size: 13px; font-weight: 700; color: var(--teal-ink); margin-top: var(--s3); }
      .td-dlg-act { display: flex; justify-content: flex-end; gap: var(--s2); margin-top: var(--s4); flex-wrap: wrap; }
      .td-tlist { margin-top: var(--s3); }
      .td-trow { display: grid; grid-template-columns: 36px 150px 1fr; gap: var(--s2); align-items: center; padding: var(--s2) 0; border-bottom: 1px solid var(--line); }
      .td-trow b { color: var(--ink-3); text-align: center; }
      .td-trow .btn { padding: 6px; min-width: 0; justify-content: center; }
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

  // 교재 목록: 저장본 + 바뀐 것만 받기 (core/tb-items.js — 하루 읽기 사용량 절약)
  const unsub = watchItems(db, (items) => {
    all = items;
    setTimeout(render, 0);   // 포커스 이동이 끝난 뒤 그림 (입력 중인 칸 보호)
  }, (e) => msg(`교재 목록을 읽지 못했습니다 (${e.code}). 권한이나 보안 규칙을 확인하세요.`, true));
  ctx.track(() => unsub());
  let logs = [];
  const unsubLog = onSnapshot(collection(db, LOG), (snap) => {
    logs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (page === "student") { renderGive(); renderStock(); renderStudent(); }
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
    showPanels();
    render();
  }));
  let sub = "give";
  function showPanels() {
    el.querySelectorAll("[data-panel]").forEach((p) => { p.hidden = p.dataset.panel !== page || (!!p.dataset.subp && p.dataset.subp !== sub); });
    if (page === "student") checkHelper();
  }
  el.querySelectorAll("[data-sub]").forEach((b) => b.addEventListener("click", () => {
    sub = b.dataset.sub;
    el.querySelectorAll("[data-sub]").forEach((x) => x.classList.toggle("on", x === b));
    showPanels(); render();
    if (sub === "give") $("[data-scan]").focus();
  }));

  function render() {
    const got = all.filter((b) => b.입고확인);
    const doneN = got.filter((b) => b.배부완료).length;
    $("[data-stat]").textContent = `배부 완료 ${doneN} / 입고 완료 ${got.length}`;
    if (page === "class") renderClass(got, doneN);
    if (page === "student") { renderBooks(got); renderGive(); renderStock(); renderStudent(); }
    if (page === "week") renderWeek();
    if (page === "teachers") renderTeachers();
  }

  // ── 선생님 부제 (textbook_meta/teacherOrder) ──
  let order = {};   // { 학과: [{ name, sub }] }
  const unsubOrder = onSnapshot(doc(db, ...ORDER), (d) => {
    order = (d.exists() && d.data()) || {};
    if (page === "week") renderWeek();
    if (page === "teachers" && !$("[data-t-list]").contains(document.activeElement)) renderTeachers();
  }, () => {});
  ctx.track(() => unsubOrder());
  const deptsOf = () => [...new Set(all.map((b) => b.학과).filter(Boolean))].sort((a, b) => deptRank(a) - deptRank(b) || a.localeCompare(b, "ko"));
  // 학과의 선생님: 가나다순 + 저장된 부제
  function teachersOf(dept) {
    const names = [...new Set(all.filter((b) => b.학과 === dept && b.강사).map((b) => b.강사))].sort((a, b) => a.localeCompare(b, "ko"));
    const saved = Array.isArray(order[dept]) ? order[dept] : [];
    return names.map((name) => ({ name, sub: saved.find((t) => t.name === name)?.sub || "" }));
  }
  async function saveOrder(dept, list) {
    try {
      await setDoc(doc(db, ...ORDER), { [dept]: list.map(({ name, sub }) => ({ name, sub: sub || "" })), 수정: serverTimestamp() }, { merge: true });
      $("[data-t-msg]").textContent = "저장했습니다.";
    } catch (e) { $("[data-t-msg]").textContent = `저장하지 못했습니다 (${e.code || e.message})`; }
  }
  function renderTeachers() {
    const sel = $("[data-t-dept]"), cur = sel.value, depts = deptsOf();
    sel.innerHTML = depts.map((d) => `<option>${esc(d)}</option>`).join("");
    sel.value = depts.includes(cur) ? cur : depts[0] || "";
    const list = teachersOf(sel.value);
    $("[data-t-list]").innerHTML = list.length ? list.map((t, i) => `<div class="td-trow" data-ti="${i}">
      <b>${i + 1}</b><span>${esc(t.name)}T</span>
      <input class="input" data-t-sub value="${esc(t.sub || "")}" placeholder="부제 (예: Crux 문학)"></div>`).join("")
      : `<p class="muted">이 학과에 선생님이 없습니다.</p>`;
  }
  $("[data-t-dept]").addEventListener("change", () => { $("[data-t-msg]").textContent = ""; renderTeachers(); });
  $("[data-t-list]").addEventListener("change", (e) => {
    if (!e.target.matches("[data-t-sub]")) return;
    const dept = $("[data-t-dept]").value, list = teachersOf(dept), i = Number(e.target.closest("[data-ti]").dataset.ti);
    list[i].sub = e.target.value.trim(); order[dept] = list; saveOrder(dept, list);
  });

  // ── 주차별 현황 ──
  // 놓일 날짜: 배부 완료면 배부일, 아니면 배부예정일(날짜만 옮김), 없으면 강의예정일
  const placeDate = (b) => (b.배부완료 && parseDateStr(b.배부일)) || parseDateStr(b.배부예정일) || parseDateStr(b.강의예정일);
  let weekCols = [], weekRows = [];   // CSV 용
  function weekGroups() {
    // 교재(신청ID) × 놓인 주 단위로 묶음
    const g = new Map();
    for (const b of all) {
      const d = placeDate(b); if (!d || !b.강사) continue;
      const w = weekInfo(d), k = `${b.신청ID}|${w.key}`;
      if (!g.has(k)) g.set(k, { sid: b.신청ID, title: b.신청제목 || "", 강사: b.강사, 학과: b.학과 || "", week: w, date: d, items: [] });
      const x = g.get(k); x.items.push(b); if (d < x.date) x.date = d;
    }
    for (const x of g.values()) {
      const got = x.items.filter((b) => b.입고확인), done = got.filter((b) => b.배부완료);
      x.state = !got.length ? "pre" : done.length === x.items.length ? "done" : done.length ? "part" : "todo";
      const lec = x.items.map((b) => parseDateStr(b.강의예정일)).find(Boolean);
      x.moved = !!lec && weekInfo(lec).key !== x.week.key;
      x.반 = x.items.map((b) => b.반이름 || b.반코드).filter(Boolean);
    }
    return [...g.values()];
  }
  function renderWeek() {
    const groups = weekGroups();
    const months = [...new Set(groups.map((x) => x.week.month))].sort().reverse();
    const nowM = weekInfo(new Date()).month;
    if (!months.includes(nowM)) months.unshift(nowM);
    const msel = $("[data-w-month]"), curM = msel.value || nowM;
    msel.innerHTML = months.sort().reverse().map((m) => `<option value="${m}">${m.slice(0, 4)}년 ${Number(m.slice(5))}월</option>`).join("");
    msel.value = months.includes(curM) ? curM : nowM;
    const dsel = $("[data-w-dept]"), curD = dsel.value;
    dsel.innerHTML = `<option value="">학과 전체</option>` + deptsOf().map((d) => `<option>${esc(d)}</option>`).join("");
    dsel.value = curD;
    const ym = msel.value, dept = dsel.value, q = $("[data-w-q]").value.trim().toLowerCase();
    weekCols = weeksOfMonth(ym);
    const inMonth = groups.filter((x) => x.week.month === ym && (!dept || x.학과 === dept)
      && (!q || [x.title, x.강사, ...x.반].some((v) => String(v || "").toLowerCase().includes(q))));
    let html = `<thead><tr><th>선생님</th>${weekCols.map((w) => `<th>${w.label}<small>(${w.range})</small></th>`).join("")}</tr></thead><tbody>`;
    weekRows = [];
    const depts = [...new Set(inMonth.map((x) => x.학과))].sort((a, b) => deptRank(a) - deptRank(b) || a.localeCompare(b, "ko"));
    for (const d of depts) {
      html += `<tr><td class="td-dept" colspan="${weekCols.length + 1}">${esc(d || "학과 없음")}</td></tr>`;
      const tOrder = teachersOf(d);
      const names = [...new Set(inMonth.filter((x) => x.학과 === d).map((x) => x.강사))]
        .sort((a, b) => { const ia = tOrder.findIndex((t) => t.name === a), ib = tOrder.findIndex((t) => t.name === b); return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib); });
      for (const n of names) {
        const sub = tOrder.find((t) => t.name === n)?.sub || "";
        const cells = weekCols.map((w) => inMonth.filter((x) => x.학과 === d && x.강사 === n && x.week.key === w.key).sort((a, b) => a.date - b.date || a.title.localeCompare(b.title, "ko")));   // 같은 칸 안: 날짜순 → 같은 날이면 교재명순
        weekRows.push([d, `${n}T${sub ? ` (${sub})` : ""}`, ...cells.map((c) => c.map((x) => x.title).join(" / "))]);
        html += `<tr><td class="td-tname">${esc(n)}T${sub ? `<small>(${esc(sub)})</small>` : ""}</td>${cells.map((c) => `<td>${c.map((x) =>
          `<button type="button" class="td-wi w-${x.state}" data-g="${esc(x.sid)}|${x.week.key}" title="${esc(x.반.join(", "))}">${esc(x.title)}${x.moved ? ` <span class="mv">✎</span>` : ""}</button>`).join("")}</td>`).join("")}</tr>`;
      }
    }
    if (!depts.length) html += `<tr><td colspan="${weekCols.length + 1}" class="muted" style="padding:var(--s6);text-align:center">이 달에 놓인 교재가 없습니다</td></tr>`;
    $("[data-w-table]").innerHTML = html + "</tbody>";
  }
  ["[data-w-month]", "[data-w-dept]"].forEach((x) => $(x).addEventListener("change", renderWeek));
  $("[data-w-q]").addEventListener("input", renderWeek);
  $("[data-w-csv]").addEventListener("click", () => {
    const cell = (v) => { const t = String(v ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const head = ["학과", "선생님", ...weekCols.map((w) => `${w.label} (${w.range})`)];
    const csv = "\uFEFF" + [head, ...weekRows].map((r) => r.map(cell).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `교재배부_주차별현황_${$("[data-w-month]").value}.csv`;
    document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  });

  // 교재를 누르면: 배부일 고르고 배부 완료 / 날짜만 옮기기 / 배부 취소
  let dlgGroup = null;
  const dlg = $("[data-dlg]");
  $("[data-w-table]").addEventListener("click", (e) => {
    const bt = e.target.closest("[data-g]"); if (!bt) return;
    dlgGroup = weekGroups().find((x) => `${x.sid}|${x.week.key}` === bt.dataset.g); if (!dlgGroup) return;
    const x = dlgGroup, got = x.items.filter((b) => b.입고확인), done = got.filter((b) => b.배부완료), todo = got.filter((b) => !b.배부완료);
    const pre = x.items.length - got.length;
    $("[data-dlg-title]").textContent = x.title;
    $("[data-dlg-sub]").textContent = `${x.강사}T · ${x.학과} · 신청ID ${x.sid} · ${x.반.join(", ")}`;
    $("[data-dlg-lec]").value = fmtDate(x.items.map((b) => b.강의예정일).find(Boolean)) || "-";
    const allDone = x.state === "done";
    $("[data-dlg-dlabel]").textContent = allDone ? "배부일" : "배부일 (또는 옮길 날짜)";
    $("[data-dlg-date]").value = ymdOf(allDone ? (parseDateStr(done[0]?.배부일) || new Date()) : new Date());
    $("[data-dlg-state]").textContent = (allDone ? `배부 완료 (${done.length}개 반 · ${[...new Set(done.map((b) => fmtDate(b.배부일)))].join(", ")})`
      : `아직 배부 전 ${todo.length}개 반${done.length ? ` · 배부 완료 ${done.length}개 반` : ""}`) + (pre ? ` · 입고 전 ${pre}개 반 (입고 확인 후 배부 가능)` : "");
    $("[data-dlg-done]").textContent = allDone ? "배부일 저장" : `배부 완료${todo.length > 1 ? ` (${todo.length}개 반)` : ""}`;
    $("[data-dlg-done]").disabled = !allDone && !todo.length;
    $("[data-dlg-move]").hidden = allDone;
    $("[data-dlg-undo]").hidden = !done.length;
    showDlgWeek();
    dlg.showModal();
  });
  function showDlgWeek() {
    const d = parseDateStr($("[data-dlg-date]").value);
    $("[data-dlg-week]").textContent = d ? `→ ${weekInfo(d).label} (${weekInfo(d).range}) 칸에 표시됩니다` : "";
  }
  $("[data-dlg-date]").addEventListener("input", showDlgWeek);
  $("[data-dlg-cancel]").addEventListener("click", () => dlg.close());
  async function patchMany(list, data) {
    try {
      for (let i = 0; i < list.length; i += 400) {
        const b = writeBatch(db);
        list.slice(i, i + 400).forEach((x) => b.set(doc(db, ITEMS, x.id), { ...(typeof data === "function" ? data(x) : data), 수정: serverTimestamp() }, { merge: true }));
        await b.commit();
      }
      return true;
    } catch (e) { msg(`저장하지 못했습니다 (${e.code || e.message})`, true); return false; }
  }
  $("[data-dlg-done]").addEventListener("click", async () => {
    const d = parseDateStr($("[data-dlg-date]").value); if (!d || !dlgGroup) return;
    const got = dlgGroup.items.filter((b) => b.입고확인);
    if (dlgGroup.state === "done") {
      if (await patchMany(got, { 배부일: dotDate(d) })) { msg("배부일을 바꿨습니다."); dlg.close(); }
      return;
    }
    const todo = got.filter((b) => !b.배부완료);
    if (await patchMany(todo, (b) => ({ 배부완료: true, 배부일: dotDate(d), 배부자: whoAmI(), 배부수량: b.배부수량 ?? inQty(b), 배부예정일: "" }))) {
      msg(`${dlgGroup.title} · ${todo.length}개 반 배부 완료`); dlg.close();
    }
  });
  $("[data-dlg-move]").addEventListener("click", async () => {
    const d = parseDateStr($("[data-dlg-date]").value); if (!d || !dlgGroup) return;
    const todo = dlgGroup.items.filter((b) => !b.배부완료);
    if (await patchMany(todo, { 배부예정일: dotDate(d) })) { msg(`${dlgGroup.title} → ${weekInfo(d).label}로 옮겼습니다.`); dlg.close(); }
  });
  $("[data-dlg-undo]").addEventListener("click", async () => {
    if (!dlgGroup) return;
    const done = dlgGroup.items.filter((b) => b.배부완료);
    if (!confirm(`${dlgGroup.title}\n${done.length}개 반의 배부 완료를 취소할까요?`)) return;
    if (await patchMany(done, { 배부완료: false, 배부일: "", 배부자: "" })) { msg("배부 완료를 취소했습니다."); dlg.close(); }
  });

  // ── 학생별 배부 (입출고 기록) ──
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

  // ── 재고 계산 (교재·반별 입고합 − 지급합) ──
  //   입고합 = 입고확인 수량(입고확인 페이지, 실입고수량 우선) + [+입고]·재고조사 보정 기록
  //   지급합 = 반별 배부 수량(배부완료면 배부수량, 없으면 입고 수량 전부 / 배부 전이라도 배부수량을 적었으면 그 수) + 학생 지급 기록
  //   → 예: 입고 190부 중 반별 배부수량 150부로 조정하면 학생별 배부 재고는 40부부터
  const classOut = (b) => b.배부완료 ? (b.배부수량 ?? inQty(b)) : (b.배부수량 != null && b.배부수량 !== "" ? Number(b.배부수량) || 0 : 0);
  function stockMap() {
    const m = new Map();
    for (const b of all) {
      if (!b.입고확인) continue;
      const base = inQty(b), co = Number(classOut(b)) || 0;
      m.set(String(b.id), { in: base, out: co, inBase: base, classOut: co, inLog: 0, outLog: 0 });
    }
    for (const l of logs) {
      const k = String(l.invId || ""); if (!k) continue;
      const x = m.get(k) || { in: 0, out: 0, inBase: 0, classOut: 0, inLog: 0, outLog: 0 };
      if (l.type === "in") { x.in += Number(l.수량) || 0; x.inLog += Number(l.수량) || 0; }
      if (l.type === "out") { x.out += Number(l.수량) || 0; x.outLog += Number(l.수량) || 0; }
      m.set(k, x);
    }
    return m;
  }
  const confirmed = () => all.filter((b) => b.입고확인);
  const daysLeft = (v) => { const d = parseDateStr(v); if (!d) return null; const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((d - t) / 86400000); };
  function dueBadge(v) {
    const dl = daysLeft(v);
    if (dl === null) return `<span class="td-due none">기한없음</span>`;
    if (dl < 0) return `<span class="td-due exp">만료 ${-dl}일</span>`;
    if (dl <= 7) return `<span class="td-due soon">${dl === 0 ? "오늘까지" : "D-" + dl}</span>`;
    return `<span class="td-due ok">D-${dl}</span>`;
  }
  const dueKey = (v) => { const dl = daysLeft(v); return dl === null ? [1, 0] : dl >= 0 ? [0, dl] : [2, -dl]; };   // 유효(임박순) → 기한없음 → 만료

  // ── 지급: 학번 스캔 → (바코드 PC 수집기가 올린) 오늘 과목 변경 기록 → 선생님 카드 → 교재 지급 ──
  //   과목 변경 기록: subject_changes (1분마다 DSA '금일 수정 이력'을 읽어 올림) · 이름·반: 정규 마스터(너구리굴 nameRoster)
  let curStudent = { 학번: "", 이름: "" }, cardTeachers = [], openCards = new Set();
  let changes = [], syncMeta = null, metaErr = "", roster = null, rosterLoading = false;
  const todayStr = () => ymdOf(new Date());
  let chDay = todayStr(), unsubCh = null, chPinned = false;   // chPinned: 지난 날짜를 직접 고른 상태(테스트)
  function listenChanges() {
    if (unsubCh) unsubCh();
    if (!chPinned) chDay = todayStr();
    const di = $("[data-ch-day]"); if (di) di.value = chDay;
    unsubCh = onSnapshot(query(collection(db, CHANGES), where("날짜", "==", chDay)), (snap) => {
      changes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderSyncState();
    }, (e) => { $("[data-helper]").textContent = `과목 변경 기록을 읽지 못했습니다 (${e.code}) — 보안 규칙을 확인하세요`; $("[data-helper]").className = "muted td-helper off"; });
  }
  listenChanges();
  ctx.track(() => unsubCh && unsubCh());
  const unsubMeta = onSnapshot(doc(db, ...CHANGES_META), (d) => { metaErr = ""; syncMeta = d.exists() ? d.data() : null; renderSyncState(); }, (e) => { metaErr = e.code || "오류"; renderSyncState(); });
  ctx.track(() => unsubMeta());
  $("[data-ch-day]").addEventListener("change", (e) => {
    const v = e.target.value || todayStr();
    chPinned = v !== todayStr(); chDay = v; listenChanges();
  });
  const syncTimer = setInterval(() => { if (!chPinned && todayStr() !== chDay) listenChanges(); renderSyncState(); }, 30000);
  ctx.track(() => clearInterval(syncTimer));
  function renderSyncState() {
    const h = $("[data-helper]"); if (!h) return;
    const last = syncMeta?.last?.toDate ? syncMeta.last.toDate() : null;
    const ageMin = last ? (Date.now() - last.getTime()) / 60000 : Infinity;
    const ok = last && ageMin < 3 && syncMeta.ok !== false;
    const hm = last ? `${String(last.getHours()).padStart(2, "0")}:${String(last.getMinutes()).padStart(2, "0")}` : "";
    const dayTxt = chPinned ? `${chDay.slice(5).replace("-", ".")} 변경` : "오늘 변경";
    if (metaErr) { h.textContent = `수집 상태를 읽지 못했습니다 (${metaErr}) — 콘솔에 최신 보안 규칙(subject_changes)이 게시됐는지 확인하세요`; h.className = "muted td-helper off"; return; }
    h.textContent = chPinned ? `[테스트] ${dayTxt} ${changes.length}건으로 찾는 중 — 날짜를 오늘로 돌려 놓으세요`
      : ok ? `과목 변경 수집 ${hm} 갱신 · ${dayTxt} ${changes.length}건${syncMeta.rows != null ? ` (DSA 금일 수정 이력 ${syncMeta.rows}줄 중)` : ""}`
      : !last ? "과목 변경 수집기가 아직 실행된 적이 없습니다 — 바코드 PC에서 수집기를 켜 주세요 (선생님 직접 고르기는 가능)"
      : syncMeta.ok === false ? `과목 변경 수집 오류 (${hm}): ${syncMeta.err || ""} — 바코드 PC 수집기 창을 확인하세요`
      : `과목 변경 수집이 ${Math.round(ageMin)}분째 멈춰 있습니다 (마지막 ${hm}) — 바코드 PC 수집기를 확인하세요`;
    h.className = `muted td-helper ${ok ? "on" : "off"}`;
  }
  async function loadRoster() {
    if (roster || rosterLoading) return; rosterLoading = true;
    try {
      const idToken = await ctx.auth.currentUser.getIdToken();
      const d = await (await fetch(ACCESS_REQUEST_URL, { method: "POST", body: JSON.stringify({ idToken, action: "nameRoster" }) })).json();
      if (d.ok) roster = new Map((d.students || []).map((x) => [String(x.studentId), x]));
    } catch (e) { /* 이름 없이 진행 */ }
    rosterLoading = false;
  }
  function checkHelper() { loadRoster(); renderSyncState(); }
  $("[data-scan]").addEventListener("keydown", async (e) => {
    if (e.key !== "Enter") return;
    const v = e.target.value.trim(); if (!v) return;
    e.target.value = "";
    if (!roster) await loadRoster();
    const st = roster?.get(v);
    curStudent = { 학번: v, 이름: st?.name || "" };
    // 그 학생의 오늘 변경 → 항목(과목 칸)별 마지막 변경의 '바뀐 뒤' 선생님
    const mine = changes.filter((c) => String(c.학번) === v).sort((a, b) => String(a.수정일시).localeCompare(String(b.수정일시)));
    const bySlot = new Map();
    for (const c of mine) { const sl = cm_slot(c); bySlot.set(sl, c); }
    const seen = new Set();
    cardTeachers = [...bySlot.values()].filter((c) => c.선생님후).filter((c) => !seen.has(c.선생님후) && seen.add(c.선생님후))
      .map((c) => ({ 과목: c.과목후 || c.항목 || "", 선생님: c.선생님후 }));
    openCards = new Set(cardTeachers.length === 1 ? [cardTeachers[0].선생님] : []);
    $("[data-scan-stat]").innerHTML = `학번 ${esc(v)}${st ? ` · ${esc(st.name)}${st.cls ? ` · ${esc(st.cls)}반` : ""}` : ""} · ${chPinned ? chDay.slice(5).replace("-", ".") : "오늘"} 변경 ${mine.length}건 → 받을 선생님 ${cardTeachers.length}명`
      + (cardTeachers.length ? "" : " — 바뀐 수업이 없습니다. 필요하면 선생님을 직접 고르세요.")
      + (mine.length ? `<details style="margin-top:6px;text-align:left"><summary style="cursor:pointer">변경 내역 보기</summary>${mine.map((c) =>
        `<div style="font-size:12px;margin-top:4px">${esc(String(c.수정일시).slice(11, 16))} · ${esc(c.원문)}${c.선생님후 ? ` <b>→ ${esc(c.선생님후)}</b>` : ""}</div>`).join("")}</details>` : "");
    renderGive();
  });
  // 같은 과목 칸(예: 국어·선택과목의 조합)에서 여러 번 바꿨으면 마지막 것만
  function cm_slot(c) {
    const m = String(c.원문 || "").split("▶").pop().match(/([A-Za-z가-힣0-9]+(?:\([가-힣]+\))?)\.?\(([^()]*(?:\([^()]*\))?)\)\)/);
    return `${c.항목 || ""}|${m ? m[1] : c.원문}`;
  }
  $("[data-pick-t]").addEventListener("change", (e) => {
    const t = e.target.value; e.target.value = ""; if (!t) return;
    if (!curStudent.학번) { msg("먼저 학번을 스캔하거나 입력하세요.", true); $("[data-scan]").focus(); return; }
    if (!cardTeachers.some((c) => c.선생님 === t)) cardTeachers.push({ 과목: "직접 선택", 선생님: t });
    openCards.add(t); renderGive();
  });
  function teacherBooks(t, sm) {
    return confirmed().filter((b) => String(b.강사 || "").trim() === t)
      .map((b) => ({ b, 재고: (sm.get(b.id)?.in || 0) - (sm.get(b.id)?.out || 0) }))
      .sort((x, y) => { const a = dueKey(x.b.교재사용기한), c = dueKey(y.b.교재사용기한); return a[0] - c[0] || a[1] - c[1] || cleanTitle(x.b.신청제목).localeCompare(cleanTitle(y.b.신청제목), "ko"); });
  }
  function renderGive() {
    const sm = stockMap();
    const today = ymdOf(new Date());
    const outToday = logs.filter((l) => l.type === "out" && String(l.ts || "").slice(0, 10) === today).reduce((n, l) => n + (Number(l.수량) || 0), 0);
    $("[data-today-out]").textContent = `오늘 지급 ${outToday}권`;
    const ps = $("[data-pick-t]");
    ps.innerHTML = `<option value="">선생님 직접 고르기</option>` + [...new Set(confirmed().map((b) => String(b.강사 || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko")).map((t) => `<option>${esc(t)}</option>`).join("");
    $("[data-tcards]").innerHTML = cardTeachers.map((c) => {
      const open = openCards.has(c.선생님);
      const list = open ? teacherBooks(c.선생님, sm) : [];
      return `<div class="td-tcard" data-tc="${esc(c.선생님)}">
        <button type="button" class="td-tcard-h" data-tc-toggle><span class="td-subj">${esc(c.과목)}</span><b>${esc(c.선생님)} 선생님</b><span class="chev">${open ? "교재 숨기기 ▴" : "교재 보기 ▾"}</span></button>
        ${open ? `<div class="td-tcard-body">${list.length ? list.map(({ b, 재고 }) => { const dl = daysLeft(b.교재사용기한); return `<div class="td-brow ${dl !== null && dl < 0 ? "is-exp" : ""}">
          <div class="t"><b>${esc(cleanTitle(b.신청제목))}</b><small>${dueBadge(b.교재사용기한)}${esc(b.반이름 || b.반코드 || "")} · ${esc(b.학과 || "")}${b.교재사용기한 ? ` · ${esc(fmtDate(b.교재사용기한))}` : ""}</small></div>
          <span class="td-stock ${재고 <= 0 ? "zero" : ""}"><b>${재고}</b> 권</span>
          <button class="btn" type="button" data-give="${esc(b.id)}" ${재고 <= 0 ? "disabled" : ""}>${재고 <= 0 ? "재고 없음" : "지급 −1"}</button></div>`; }).join("")
          : `<p class="muted">이 선생님의 입고 확인된 교재가 없습니다.</p>`}</div>` : ""}</div>`;
    }).join("");
  }
  $("[data-tcards]").addEventListener("click", async (e) => {
    const tg = e.target.closest("[data-tc-toggle]");
    if (tg) { const t = tg.closest("[data-tc]").dataset.tc; openCards.has(t) ? openCards.delete(t) : openCards.add(t); renderGive(); return; }
    const gv = e.target.closest("[data-give]"); if (!gv) return;
    const b = all.find((x) => x.id === gv.dataset.give); if (!b) return;
    if (!curStudent.학번) { msg("먼저 학번을 스캔하세요.", true); return; }
    const sm = stockMap(); if (((sm.get(b.id)?.in || 0) - (sm.get(b.id)?.out || 0)) < 1) { msg("재고가 부족합니다.", true); return; }
    gv.disabled = true;
    try {
      await addDoc(collection(db, LOG), {
        type: "out", invId: b.id, 책제목: cleanTitle(b.신청제목), 선생님: b.강사 || "", 학과: b.학과 || "",
        학생: curStudent.이름 || curStudent.학번, 학번: curStudent.학번, 수량: 1, ts: new Date().toISOString(),
        입력자: myEmail, 입력자이름: whoAmI(), 출처: "qsa", 등록: serverTimestamp(),
      });
      msg(`${cleanTitle(b.신청제목)} 지급 완료 (${curStudent.학번}${curStudent.이름 ? ` ${curStudent.이름}` : ""})`);
    } catch (er) { msg(`지급 기록을 남기지 못했습니다 (${er.code || er.message})`, true); gv.disabled = false; }
  });

  // ── 재고 관리 ──
  $("[data-inv-q]").addEventListener("input", renderStock);
  function renderStock() {
    const sm = stockMap(), q = $("[data-inv-q]").value.trim().toLowerCase();
    const list = confirmed().filter((b) => !q || [b.신청ID, b.id, cleanTitle(b.신청제목), b.강사, b.반이름, b.반코드].some((v) => String(v || "").toLowerCase().includes(q)))
      .sort((a, b) => String(a.강사 || "").localeCompare(String(b.강사 || ""), "ko") || cleanTitle(a.신청제목).localeCompare(cleanTitle(b.신청제목), "ko"));
    $("[data-inv-count]").textContent = `${confirmed().length}종`;
    $("[data-inv-rows]").innerHTML = list.slice(0, 1500).map((b) => {
      const x = sm.get(b.id) || { in: 0, out: 0, inBase: 0, classOut: 0, inLog: 0, outLog: 0 }, cur = x.in - x.out;
      return `<tr><td class="mono">${esc(b.신청ID || String(b.id).split("_")[0])}</td><td>${esc(b.강사 || "")}</td><td class="left">${esc(cleanTitle(b.신청제목))}</td><td>${esc(b.반이름 || b.반코드 || "")}</td><td>${dueBadge(b.교재사용기한)}</td>
        <td>${inQty(b)}</td><td title="입고확인 ${x.inBase} + 추가입고·보정 ${x.inLog}">${x.in}</td><td title="반별 배부 ${x.classOut} + 학생 지급 ${x.outLog}">${x.out}</td><td style="font-weight:800;color:${cur <= 0 ? "var(--danger)" : "var(--teal-ink)"}">${cur}</td>
        <td><button class="btn btn-line" type="button" data-instk="${esc(b.id)}">+입고</button></td></tr>`;
    }).join("") || `<tr><td colspan="10" class="muted" style="padding:var(--s6)">입고 확인된 교재가 없습니다</td></tr>`;
  }
  $("[data-inv-rows]").addEventListener("click", async (e) => {
    const bt = e.target.closest("[data-instk]"); if (!bt) return;
    const b = all.find((x) => x.id === bt.dataset.instk); if (!b) return;
    const n = prompt(`[${cleanTitle(b.신청제목)} · ${b.반이름 || b.반코드 || ""}]\n들어온 수량을 입력하세요`, ""); if (n === null) return;
    const qty = parseInt(n, 10); if (!qty || qty <= 0) { msg("1 이상의 숫자를 입력하세요.", true); return; }
    try {
      await addDoc(collection(db, LOG), { type: "in", invId: b.id, 책제목: cleanTitle(b.신청제목), 선생님: b.강사 || "", 학과: b.학과 || "", 수량: qty, ts: new Date().toISOString(),
        입력자: myEmail, 입력자이름: whoAmI(), 출처: "qsa", 등록: serverTimestamp() });
      msg(`${cleanTitle(b.신청제목)} +${qty}권 입고`);
    } catch (er) { msg(`입고 기록을 남기지 못했습니다 (${er.code || er.message})`, true); }
  });
  $("[data-tmpl]").addEventListener("click", async () => {
    try { await loadScript("XLSX", XLSX_URL); } catch (e) { msg(e.message, true); return; }
    const sm = stockMap();
    const rows = [["선생님", "교재명", "반", "ID", "현재수량"], ...confirmed()
      .sort((a, b) => String(a.강사 || "").localeCompare(String(b.강사 || ""), "ko") || cleanTitle(a.신청제목).localeCompare(cleanTitle(b.신청제목), "ko"))
      .map((b) => { const x = sm.get(b.id) || { in: 0, out: 0 }; return [b.강사 || "", cleanTitle(b.신청제목), b.반이름 || b.반코드 || "", b.id, x.in - x.out]; })];
    const ws = XLSX.utils.aoa_to_sheet(rows); ws["!cols"] = [{ wch: 12 }, { wch: 40 }, { wch: 12 }, { wch: 16 }, { wch: 10 }];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "재고");
    XLSX.writeFile(wb, `QUETTA_재고양식_${ymdOf(new Date())}.xlsx`);
  });
  let pendingUp = [];
  $("[data-xlsx]").addEventListener("change", async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try { await loadScript("XLSX", XLSX_URL); } catch (er) { msg(er.message, true); return; }
    const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
    const data = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    const head = (data[0] || []).map((h) => String(h || "").trim());
    const col = (name, def) => { const i = head.indexOf(name); return i >= 0 ? i : def; };
    const cT = col("선생님", 0), cB = col("교재명", 1), cId = col("ID", -1), cQ = col("현재수량", head.length >= 5 ? 4 : 2);
    const norm = (v) => String(v || "").replace(/\s+/g, "").toLowerCase();
    const sm = stockMap(), books = confirmed(), fails = [];
    pendingUp = [];
    for (const r of data.slice(1)) {
      if (!r || !r.length) continue;
      const t = String(r[cT] || "").trim(), title = String(r[cB] || "").trim(), qty = parseInt(r[cQ], 10);
      if (!t && !title) continue;
      if (isNaN(qty)) { fails.push(`${t}/${title} (수량 없음)`); continue; }
      let b = cId >= 0 && r[cId] ? books.find((x) => x.id === String(r[cId]).trim()) : null;
      if (!b) { const c = books.filter((x) => String(x.강사 || "").trim() === t && norm(cleanTitle(x.신청제목)) === norm(title)); if (c.length === 1) b = c[0]; }
      if (!b) { fails.push(`${t}/${title} (매칭 실패)`); continue; }
      const x = sm.get(b.id) || { in: 0, out: 0 };
      pendingUp.push({ b, now: x.in - x.out, target: Math.max(0, qty) });
    }
    const changed = pendingUp.filter((u) => u.target !== u.now);
    $("[data-upl]").innerHTML = `<b>${pendingUp.length}종</b> 확인 · 바뀌는 것 <b>${changed.length}종</b>${fails.length ? ` · <span style="color:var(--danger)">매칭 실패 ${fails.length}종: ${esc(fails.slice(0, 6).join(", "))}${fails.length > 6 ? " …" : ""}</span>` : ""}
      ${changed.length ? `<div class="muted" style="margin:4px 0">예: ${esc(changed.slice(0, 4).map((u) => `${cleanTitle(u.b.신청제목)} ${u.now}→${u.target}`).join(", "))}</div><button class="btn" type="button" data-apply>이대로 재고 반영</button>` : ""}`;
  });
  $("[data-upl]").addEventListener("click", async (e) => {
    if (!e.target.closest("[data-apply]")) return;
    const changed = pendingUp.filter((u) => u.target !== u.now);
    if (!changed.length || !confirm(`${changed.length}종의 현재고를 엑셀 값으로 맞춥니다 (차이만큼 '재고조사 보정' 입고 기록). 진행할까요?`)) return;
    const now = new Date().toISOString();
    try {
      for (let i = 0; i < changed.length; i += 400) {
        const bt = writeBatch(db);
        changed.slice(i, i + 400).forEach((u) => bt.set(doc(collection(db, LOG)), { type: "in", invId: u.b.id, 책제목: cleanTitle(u.b.신청제목), 선생님: u.b.강사 || "", 학과: u.b.학과 || "",
          수량: u.target - u.now, 메모: "재고조사 보정", ts: now, 입력자: myEmail, 입력자이름: whoAmI(), 출처: "qsa", 등록: serverTimestamp() }));
        await bt.commit();
      }
      $("[data-upl]").innerHTML = `<b style="color:var(--teal-ink)">완료: ${changed.length}종 재고 반영</b>`; pendingUp = [];
    } catch (er) { msg(`반영하지 못했습니다 (${er.code || er.message})`, true); }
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
      if (distMode === "today" && !(b.배부완료 && fmtDate(b.배부일) === todayDot())) return false;
      if (dept && b.학과 !== dept) return false;
      if (q && ![b.반이름, b.신청제목, b.강사, b.신청ID, b.반코드].some((v) => String(v || "").toLowerCase().includes(q))) return false;
      return true;
    }).sort((a, b) => String(a.반이름 || a.반코드 || "").localeCompare(String(b.반이름 || b.반코드 || ""), "ko")
      || ((parseDateStr(b.입고확인일) || 0) - (parseDateStr(a.입고확인일) || 0)));
    $("[data-count]").textContent = `${list.length}건`;
    $("[data-rows]").innerHTML = list.length ? list.slice(0, 1500).map((b) => `<tr class="${b.배부완료 ? "is-done" : ""}" data-did="${esc(b.id)}">
      <td><button class="td-chk" type="button" data-toggle title="${b.배부완료 ? "배부 완료 취소" : "배부 완료"}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></button></td>
      <td>${esc(b.반이름 || b.반코드 || "")}</td><td class="left">${esc(b.신청제목 || "")}</td><td>${esc(b.강사 || "")}</td><td>${esc(b.신청ID)}</td>
      <td>${esc(fmtDate(b.강의예정일))}</td><td>${esc(fmtDate(b.입고확인일))}</td><td>${inQty(b)}</td>
      <td><input type="number" min="0" data-qty value="${b.배부수량 ?? ""}" placeholder="${inQty(b)}"></td>
      <td class="left"><input data-memo value="${esc(b.배부메모 || "")}" placeholder="결석자 미배부 등"></td>
      <td class="td-who">${b.배부완료 ? `${esc(fmtDate(b.배부일))} · ${esc(b.배부자 || "")}` : ""}</td></tr>`).join("")
      + (list.length > 1500 ? `<tr><td colspan="11" class="muted">앞의 1500건만 표시합니다. 검색으로 좁혀 주세요.</td></tr>` : "")
      : `<tr><td colspan="11" class="muted" style="padding:var(--s6)">${distMode === "todo" ? "배부 안 된 교재가 없습니다" : "해당하는 교재가 없습니다"}</td></tr>`;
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
