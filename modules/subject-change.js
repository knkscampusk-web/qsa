// 수업운영 › 과목 변경 (미리보기 v21 이식)
//  화면(page): process 처리(행정실) · settings 설정(행정실) · homeroom 담임 (sc_staff 의 hrIds 담당분만)
//  데이터: 전용 Firebase 프로젝트 quetta-subject-change (core/config.js 의 linkedProjects.subjectChange)
//   · QSA 와 같은 Google 계정으로 그 프로젝트에도 로그인(linkSignIn)하고, sc_staff/{이메일} 의 role 로 권한을 확인
//   · 실제 접근 차단은 그 프로젝트의 보안 규칙이 함 (allow read, write: if true 없음)
//  화면은 ShadowRoot 안에 그려서 QSA 의 CSS·id 와 섞이지 않게 함
import { getAuth, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getLinkedApp } from "../core/firebase.js";
import { linkSignIn } from "../core/auth.js";
import { linkedProjects } from "../core/config.js";
import { createEngine } from "./subject-change/engine.js";
import { ENGINE_CSS } from "./subject-change/engine-css.js";
import { createStore } from "./subject-change/store.js";

// 공용 계정: 여러 사람이 같이 쓰므로 처리할 때 담당자를 고름. 그 밖의 개인 계정은 로그인한 사람(sc_staff 의 name)으로 자동 기록
const SHARED_ACCOUNTS = ["knkscampusk@gmail.com"];
// 학생 페이지 스위치 (보안 규칙 v7 이 같은 값을 확인함)
const GATE_LABEL = { open: "열기", view: "보기만", closed: "닫기" };
const GATE_HELP = {
  open: "학생이 들어와서 신청·취소할 수 있습니다.",
  view: "학생은 들어와서 내 신청 현황만 봅니다. 신청·취소는 막힙니다.",
  closed: "학생에게 안내 문구만 보입니다. 이미 들어와 있던 학생도 바로 막힙니다.",
};
const GATE_DEFAULT_MSG = {
  view: "지금은 과목 변경 신청·취소를 잠시 멈췄습니다. 내 신청 현황은 볼 수 있어요.",
  closed: "지금은 과목 변경 신청 페이지를 점검하고 있습니다. 잠시 후 다시 들어와 주세요.",
};
const XLSX_URL = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
const DEFAULTS = {
  introMsg: "지금 열린 신청 기간에 맞춰 신청할 수 있습니다. 과목에 따라 담임 선생님 승인을 거쳐 행정실에서 승인하면 디멤버에 반영되고 이 화면에 결과가 표시됩니다.",
  noticeMsg: "신청 즉시 반영되지 않습니다. 선생님 승인 후에도 처리에 시간이 더 걸릴 수 있습니다.\n수업 최소 1일 전까지 신청해 주세요.\n월요일 수업은 금요일 오전까지 신청해 주세요.\n선생님 승인 여부 등에 따라 확인이 더 늦어질 수 있습니다.",
  closedMsg: "지금은 과목 변경 신청 기간이 아닙니다. 신청 기간은 공지를 확인해 주세요.",
  phrases: {
    homeroom: ["상담 완료했습니다. 승인합니다.", "학습 계획을 확인했습니다.", "이번 달은 유지하고 다음 달에 다시 이야기해요.", "상담 후 다시 신청해 주세요."],
    admin: ["디멤버에 반영하겠습니다.", "시간표가 겹쳐 조정이 필요합니다.", "다음 주 월요일부터 적용됩니다."],
  },
};
const SHELL = `
<main id="app"></main>
<div id="toast" role="status" aria-live="polite"></div>
<div id="helpPop" class="help-pop" role="tooltip" hidden></div>
<div id="dlg" hidden><div class="dlg-bg"><div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="dlgMsg">
  <div class="dlg-icon"><i data-lucide="triangle-alert"></i></div><p id="dlgMsg"></p>
  <div id="dlgDetail"></div>
  <label id="dlgCheckWrap" class="dlg-check" hidden><input type="checkbox" id="dlgCheck"><span id="dlgCheckLabel"></span></label>
  <div class="dlg-row"><button class="btn btn-ghost" id="dlgCancel">취소</button><button class="btn btn-primary" id="dlgOk">확인</button></div>
</div></div></div>`;

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function loadScript(g, src) {
  if (window[g]) return Promise.resolve();
  return new Promise((res, rej) => { const t = document.createElement("script"); t.src = src; t.onload = res; t.onerror = () => rej(new Error("스크립트를 불러오지 못했습니다")); document.head.append(t); });
}
// lucide 아이콘을 ShadowRoot 안에서 그림 (lucide.createIcons 는 document 만 봄)
const pascal = (n) => n.replace(/(^|-)(\w)/g, (_, __, c) => c.toUpperCase());
function iconsIn(root) {
  const L = window.lucide; if (!L?.createElement || !L.icons) return;
  root.querySelectorAll("i[data-lucide]").forEach((el) => {
    const name = el.getAttribute("data-lucide"); const node = L.icons[pascal(name)];
    if (!node) return;
    const svg = L.createElement(node);
    svg.setAttribute("class", `lucide lucide-${name} ${el.getAttribute("class") || ""}`.trim());
    for (const a of ["aria-hidden", "style"]) if (el.hasAttribute(a)) svg.setAttribute(a, el.getAttribute(a));
    if (!svg.hasAttribute("aria-hidden")) svg.setAttribute("aria-hidden", "true");
    el.replaceWith(svg);
  });
}

export async function mount(el, ctx, page = "settings") {
  const note = (html, tone = "") => { el.innerHTML = `<div class="notice ${tone}">${html}</div>`; };
  if (!linkedProjects.subjectChange?.apiKey) {
    note("과목 변경 프로젝트 연결값이 없습니다. <code>core/config.js</code> 의 <code>linkedProjects.subjectChange</code> 를 채워 주세요.", "notice-error");
    return;
  }
  const app = getLinkedApp("subjectChange");
  const auth = getAuth(app);
  const db = getFirestore(app);
  const me = ctx.profile.email;

  // 1) 과목 변경 프로젝트에 같은 Google 계정으로 로그인
  //  · 브라우저에 저장된 로그인이 다시 살아날 때까지 먼저 기다림 (안 기다리면 매번 '연결' 버튼이 뜸)
  //  · 다른 계정으로 연결돼 있으면 그 연결을 끊음 (같이 쓰는 PC 대비)
  //  · 자동 로그인은 1.5초만 기다리고, 안 되면 버튼을 보여 준 채 QSA 로딩 표시를 바로 끝냄
  const signedIn = () => auth.currentUser && auth.currentUser.email?.toLowerCase() === me;
  try { await auth.authStateReady(); } catch {}
  if (auth.currentUser && !signedIn()) { try { await signOut(auth); } catch {} }
  if (!signedIn()) await Promise.race([linkSignIn(app).catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
  if (!signedIn()) {
    el.innerHTML = `<div class="notice">과목 변경 데이터는 별도 프로젝트에 있어 처음 한 번 더 연결해야 합니다.
      <button class="btn btn-brand btn-sm" type="button" data-link style="margin-left:var(--s3)">과목 변경 데이터 연결</button></div>`;
    el.querySelector("[data-link]").onclick = async () => {
      try { await linkSignIn(app); } catch (e) { note(`로그인하지 못했습니다 (${esc(e.code || e.message)})`, "notice-error"); return; }
      if (signedIn()) proceed().catch((e) => note(esc(e.message || e), "notice-error"));
      else note("QSA 와 같은 Google 계정으로 로그인해 주세요.", "notice-error");
    };
    return;
  }
  return proceed();

  async function proceed() {

  // 2) 권한: 전용 프로젝트의 sc_staff/{이메일}
  let staff;
  try { const s = await getDoc(doc(db, "sc_staff", me)); staff = s.exists() ? s.data() : null; } catch (e) { staff = null; }
  const asHr = page === "homeroom";
  const hrIds = asHr ? (staff?.hrIds || []).filter((x) => typeof x === "string" && x) : [];
  if (asHr && (staff?.role !== "homeroom" || !hrIds.length)) {
    note(`이 계정(<b>${esc(me)}</b>)은 과목 변경 담임 계정으로 등록돼 있지 않습니다. 행정실에 담임 등록을 요청해 주세요.`, "notice-error");
    return;
  }
  if (!asHr && staff?.role !== "admin") {
    note(`이 계정(<b>${esc(me)}</b>)은 과목 변경 행정실 계정으로 등록돼 있지 않습니다. ${page === "settings" ? "설정" : "처리"}은 행정실 계정만 할 수 있습니다.`, "notice-error");
    return;
  }
  const withRequests = page !== "settings";

  // 3) 데이터
  let host = null, engine = null, paintGateBarRef = null;
  const showErr = (e) => {
    const box = el.querySelector("[data-err]"); if (!box) return;
    box.hidden = false; box.textContent = e.message;
  };
  // 다른 사람이 바꾸면: 입력 중이 아니면 바로 다시 그림, 입력 중이면 안내만
  const typing = () => { const a = host?.shadowRoot?.activeElement; return !!a && /^(TEXTAREA|INPUT|SELECT)$/.test(a.tagName) && !!a.value; };
  const onRemote = () => {
    try { paintGateBarRef?.(); } catch {}
    if (engine && !typing()) { engine.reload(); return; }
    const b = el.querySelector("[data-remote]"); if (b) b.hidden = false;
  };
  const store = createStore(db, { defaults: DEFAULTS, who: me, onError: showErr, withRequests,
    role: asHr ? "homeroom" : "admin", hrIds,
    onRemoteChange: onRemote,
    onConflict: (ids) => {
      showErr(new Error(`다른 사람이 먼저 처리한 신청이 있어 ${ids.length}건은 저장하지 않았습니다. 최신 상태로 다시 보여 드립니다.`));
      engine?.reload();
    } });
  ctx.track(() => store.close());
  el.innerHTML = `<p class="muted">불러오는 중…</p>`;
  try {
    await Promise.all([store.ready, store.loadStudents(), loadScript("XLSX", XLSX_URL).catch(() => {})]);
  } catch (e) {
    const denied = e.code === "permission-denied" || /permission/i.test(e.message || "");
    note(`${esc(e.message || e.code)}${denied ? "<br>과목 변경 프로젝트의 보안 규칙이 최신 버전인지(Firestore › 규칙 3번째 줄) 확인해 주세요." : ""}`, "notice-error");
    return;
  }

  // 행정실: 가져오기로 새로 들어온 학생에게 반별 수학담임·대상 명단을 맞춰 둠 (바뀐 학생만 씀)
  if (!asHr) store.syncStudents();
  const info = store.studentInfo();
  el.innerHTML = `
    <div class="notice notice-error" data-err hidden></div>
    <div class="notice" data-remote hidden>다른 사람이 과목 변경 ${withRequests ? "신청이나 설정" : "설정"}을 바꿨습니다. <button class="btn btn-line btn-sm" type="button" data-refresh>최신으로 다시 보기</button></div>
    ${!asHr ? `<div class="notice" data-gatebar hidden></div>` : ""}
    ${page === "settings" ? `<section class="card" data-gate style="margin:0 0 var(--s4)">
      <div class="card-head"><h2>학생 페이지</h2><span class="muted" style="font-size:13px" data-gatenow></span></div>
      <div class="card-body">
        <div style="display:flex;gap:var(--s2);flex-wrap:wrap;margin-bottom:var(--s2)">
          ${Object.keys(GATE_LABEL).map((g) => `<button type="button" class="btn btn-line btn-sm" data-gatepick="${g}">${GATE_LABEL[g]}</button>`).join("")}
        </div>
        <p class="muted" style="margin:0 0 var(--s3);font-size:13px" data-gatehelp></p>
        <label style="display:block;font-size:13px;font-weight:700;margin-bottom:var(--s1)">학생에게 보일 안내 문구 <span class="muted" style="font-weight:400">(보기만·닫기일 때, 비우면 기본 문구)</span></label>
        <textarea class="input" rows="2" style="width:100%;resize:vertical" data-gatemsg></textarea>
        <div style="display:flex;justify-content:flex-end;gap:var(--s2);margin-top:var(--s3)"><button type="button" class="btn btn-brand btn-sm" data-gatesave>저장</button></div>
      </div></section>` : ""}
    ${asHr && hrIds.length > 1 ? `<label class="muted" style="display:inline-flex;gap:var(--s2);align-items:center;margin:0 0 var(--s3);font-size:13px">담당<select data-hrpick class="input" style="width:auto"></select></label>` : ""}
    <p class="muted" data-stinfo style="margin:0 0 var(--s3);font-size:13px"></p>
    <div data-host></div>`;
  const paintInfo = () => {
    const i = store.studentInfo();
    if (asHr) { el.querySelector("[data-stinfo]").textContent = `담당 학생 ${i.count}명 (${i.at.toLocaleString("ko-KR")} 기준)`; return; }
    el.querySelector("[data-stinfo]").textContent = i.count
      ? `학생 ${i.count}명 (${i.at.toLocaleString("ko-KR")} 기준) · 수업 목록과 맞지 않은 시간표 칸 ${i.unmatched}개 (자습·종강 수업 포함)`
      : "아직 학생 명단이 없습니다. 과목변경 Apps Script 에서 '가져오기_반영'을 먼저 실행하세요.";
  };
  let shadow = null;
  // 담임: 담임 표시(m-이름 / l-이름)가 행정실 설정의 담임 명단에 있어야 담임 화면이 열림 (없으면 화면이 행정실 모양으로 그려지므로 막음)
  const hrName = (id) => id.slice(2);
  const known = (id) => { const s = store.getData().settings; return (id.startsWith("m-") ? s.mathTeachers : id.startsWith("l-") ? s.lncTeachers : []).includes(hrName(id)); };
  const KEY = `sc-hr:${me}`;
  const start = (hr) => {
    if (asHr && !known(hr)) {
      note(`행정실 설정의 ${hr.startsWith("m-") ? "수학담임" : "L&C담임"} 명단에 <b>${esc(hrName(hr))}</b> 선생님이 없습니다. 행정실에 확인을 요청해 주세요.`, "notice-error");
      return;
    }
    // 담당을 바꾸면 화면 자리를 새로 만듦 (이전 화면의 클릭 처리 등이 남지 않게)
    const fresh = document.createElement("div");
    fresh.setAttribute("data-host", "");
    el.querySelector("[data-host]").replaceWith(fresh);
    host = fresh; shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>${ENGINE_CSS}</style>${SHELL}`;
    engine = createEngine({
      root: shadow, role: asHr ? hr : "admin",
      staffName: asHr || SHARED_ACCOUNTS.includes(me) ? "" : (String(staff?.name || "").trim() || me), tab: page === "process" || asHr ? "pending" : page,
      getData: () => store.getData(),
      saveData: (d) => { store.saveData(d); },
      emptyData: () => store.getData(),
      icons: () => iconsIn(shadow),
    });
  };
  let cur = "";
  if (asHr) {
    try { cur = sessionStorage.getItem(KEY) || ""; } catch {}
    if (!hrIds.includes(cur)) cur = hrIds[0];
    const pick = el.querySelector("[data-hrpick]");
    if (pick) {
      pick.innerHTML = hrIds.map((id) => `<option value="${esc(id)}" ${id === cur ? "selected" : ""}>${id.startsWith("m-") ? "수학담임" : "L&C담임"} ${esc(hrName(id))}</option>`).join("");
      pick.onchange = () => { cur = pick.value; try { sessionStorage.setItem(KEY, cur); } catch {} start(cur); };
    }
  }
  start(cur);
  void info; paintInfo();

  // 학생 페이지 스위치: 처리·설정 위에 지금 상태 안내, 설정에는 바꾸는 카드
  const paintGateBar = paintGateBarRef = () => {
    const bar = el.querySelector("[data-gatebar]"); if (!bar) return;
    const g = store.gateInfo().gate;
    bar.hidden = g === "open";
    bar.innerHTML = g === "open" ? "" : `학생 페이지가 <b>${GATE_LABEL[g]}</b> 상태입니다. ${GATE_HELP[g]}${page !== "settings" ? " (과목 변경 › 설정에서 바꿀 수 있습니다)" : ""}`;
  };
  const card = el.querySelector("[data-gate]");
  let pick = store.gateInfo().gate;
  const paintCard = () => {
    if (!card) return;
    const now = store.gateInfo();
    card.querySelector("[data-gatenow]").textContent = `지금: ${GATE_LABEL[now.gate]}`;
    card.querySelectorAll("[data-gatepick]").forEach((b) => { const on = b.dataset.gatepick === pick; b.classList.toggle("btn-brand", on); b.classList.toggle("btn-line", !on); b.setAttribute("aria-pressed", on); });
    card.querySelector("[data-gatehelp]").textContent = GATE_HELP[pick];
    const ta = card.querySelector("[data-gatemsg]");
    ta.placeholder = GATE_DEFAULT_MSG[pick] || GATE_DEFAULT_MSG.closed;
    ta.disabled = pick === "open";
  };
  if (card) {
    card.querySelector("[data-gatemsg]").value = store.gateInfo().msg;
    card.querySelectorAll("[data-gatepick]").forEach((b) => { b.onclick = () => { pick = b.dataset.gatepick; paintCard(); }; });
    card.querySelector("[data-gatesave]").onclick = async () => {
      const btn = card.querySelector("[data-gatesave]"); btn.disabled = true;
      const d = store.getData();
      d.settings.studentGate = pick;
      d.settings.gateMsg = card.querySelector("[data-gatemsg]").value.trim();
      const r = await store.saveData(d);
      btn.disabled = false;
      if (!r?.error) { paintCard(); paintGateBar(); engine?.reload(); const t = card.querySelector("[data-gatenow]"); t.textContent = `지금: ${GATE_LABEL[store.gateInfo().gate]} · 저장했습니다`; }
    };
  }
  paintCard(); paintGateBar();
  el.querySelector("[data-refresh]").onclick = () => { el.querySelector("[data-remote]").hidden = true; engine.reload(); };
  }
}
