// 수업운영 › 과목 변경 (미리보기 v21 이식)
//  화면(page): settings 설정 (처리·담임은 다음 단계)
//  데이터: 전용 Firebase 프로젝트 quetta-subject-change (core/config.js 의 linkedProjects.subjectChange)
//   · QSA 와 같은 Google 계정으로 그 프로젝트에도 로그인(linkSignIn)하고, sc_staff/{이메일} 의 role 로 권한을 확인
//   · 실제 접근 차단은 그 프로젝트의 보안 규칙이 함 (allow read, write: if true 없음)
//  화면은 ShadowRoot 안에 그려서 QSA 의 CSS·id 와 섞이지 않게 함
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getLinkedApp } from "../core/firebase.js";
import { linkSignIn } from "../core/auth.js";
import { linkedProjects } from "../core/config.js";
import { createEngine } from "./subject-change/engine.js";
import { ENGINE_CSS } from "./subject-change/engine-css.js";
import { createStore } from "./subject-change/store.js";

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
  const signedIn = () => auth.currentUser && auth.currentUser.email?.toLowerCase() === me;
  if (!signedIn()) {
    try { await linkSignIn(app); } catch (e) { /* 팝업이 막히면 버튼으로 */ }
  }
  if (!signedIn()) {
    await new Promise((resolve) => {
      el.innerHTML = `<div class="notice">과목 변경 데이터는 별도 프로젝트에 있어 한 번 더 로그인해야 합니다.
        <button class="btn btn-brand btn-sm" type="button" data-link style="margin-left:var(--s3)">과목 변경 데이터 연결</button></div>`;
      el.querySelector("[data-link]").onclick = async () => {
        try { await linkSignIn(app); } catch (e) { note(`로그인하지 못했습니다 (${esc(e.code || e.message)})`, "notice-error"); return; }
        if (signedIn()) resolve(); else note("QSA 와 같은 Google 계정으로 로그인해 주세요.", "notice-error");
      };
    });
  }

  // 2) 권한: 전용 프로젝트의 sc_staff/{이메일}
  let staff;
  try { const s = await getDoc(doc(db, "sc_staff", me)); staff = s.exists() ? s.data() : null; } catch (e) { staff = null; }
  if (page === "settings" && staff?.role !== "admin") {
    note(`이 계정(<b>${esc(me)}</b>)은 과목 변경 행정실 계정으로 등록돼 있지 않습니다. 설정은 행정실 계정만 바꿀 수 있습니다.`, "notice-error");
    return;
  }

  // 3) 데이터
  let host = null, engine = null;
  const showErr = (e) => {
    const box = el.querySelector("[data-err]"); if (!box) return;
    box.hidden = false; box.textContent = e.message;
  };
  const store = createStore(db, { defaults: DEFAULTS, who: me, onError: showErr,
    onRemoteChange: () => { const b = el.querySelector("[data-remote]"); if (b) b.hidden = false; } });
  ctx.track(() => store.close());
  el.innerHTML = `<p class="muted">불러오는 중…</p>`;
  try {
    await Promise.all([store.ready, store.loadStudents(), loadScript("XLSX", XLSX_URL).catch(() => {})]);
  } catch (e) {
    note(`과목 변경 데이터를 읽지 못했습니다 (${esc(e.code || e.message)}).`, "notice-error");
    return;
  }

  const info = store.studentInfo();
  el.innerHTML = `
    <div class="notice notice-error" data-err hidden></div>
    <div class="notice" data-remote hidden>다른 사람이 과목 변경 설정을 바꿨습니다. <button class="btn btn-line btn-sm" type="button" data-refresh>최신으로 다시 보기</button></div>
    <p class="muted" data-stinfo style="margin:0 0 var(--s3);font-size:13px"></p>
    <div data-host></div>`;
  const paintInfo = () => {
    const i = store.studentInfo();
    el.querySelector("[data-stinfo]").textContent = i.count
      ? `학생 ${i.count}명 (${i.at.toLocaleString("ko-KR")} 기준) · 수업 목록과 맞지 않은 시간표 칸 ${i.unmatched}개 (자습·종강 수업 포함)`
      : "아직 학생 명단이 없습니다. 과목변경 Apps Script 에서 '가져오기_반영'을 먼저 실행하세요.";
  };
  host = el.querySelector("[data-host]");
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>${ENGINE_CSS}</style>${SHELL}`;
  engine = createEngine({
    root: shadow, role: "admin", tab: page,
    getData: () => store.getData(),
    saveData: (d) => { store.saveData(d); },
    emptyData: () => store.getData(),
    icons: () => iconsIn(shadow),
  });
  void info; paintInfo();
  el.querySelector("[data-refresh]").onclick = () => { el.querySelector("[data-remote]").hidden = true; engine.reload(); };
}
