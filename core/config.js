// QSA 설정 파일
// ─────────────────────────────────────────────────────────────
// 1) Firebase 콘솔 > 프로젝트 설정 > 내 앱(웹) 에서 받은 값을 아래에 붙여넣으세요.
//    이 값(apiKey 포함)은 브라우저에 노출되는 "웹 설정값"이라 공개돼도 되지만,
//    반드시 ① Firestore Security Rules ② API 키 HTTP referrer 제한 을 함께 걸어야 합니다.
// 2) 비밀 키(paffy API, Supabase service key, GitHub 토큰 등)는 절대 이 파일에 넣지 마세요.
// ─────────────────────────────────────────────────────────────

export const firebaseConfig = {
  apiKey: "AIzaSyChC7cRYAii31ac8yUEZA8Rex5CgpZECWQ",
  authDomain: "quetta-attendance.firebaseapp.com",
  databaseURL: "https://quetta-attendance-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "quetta-attendance",
  storageBucket: "quetta-attendance.firebasestorage.app",
  messagingSenderId: "669499495003",
  appId: "1:669499495003:web:b4d262a6123945e45d257e"
};

// 연결하는 기존 프로젝트들 (웹 설정값만. 비밀 키는 넣지 않음)
// 너구리굴(QSA-master) 웹앱 주소 — 로그인 전 '권한 요청'에서만 씀. 주소 자체는 비밀이 아니고,
// 잔디 웹훅 주소는 Apps Script 의 스크립트 속성(JANDI_WEBHOOK)에만 있습니다.
export const ACCESS_REQUEST_URL = "https://script.google.com/macros/s/AKfycbyjRyYc9_f3eOh2iq73WZZTXEyeKjpFN0MEGE62ISABLzOQa4hDQk9Lw1pQM_u0AIZnmg/exec";

export const linkedProjects = {
  //  · enroll: 등록현황 원본(quetta-2ea94). 지금은 "데이터 가져오기"에서 읽기 전용으로만 사용
  //  · scholarship: 장학 관리 원본(grades-of-test). "장학 관리 데이터 가져오기"에서 읽기 전용으로만 사용
  scholarship: {
    apiKey: "AIzaSyBQ3V-4EYiIKShPmfuNwhPMz-WiiTzi6CM",
    authDomain: "grades-of-test.firebaseapp.com",
    projectId: "grades-of-test",
    storageBucket: "grades-of-test.firebasestorage.app",
    messagingSenderId: "607351091085",
    appId: "1:607351091085:web:19b3b42ee58bb0045f57c4",
  },
  //  · seating: 모의고사 좌석 원본(quetta-seating). "모의고사 좌석 데이터 가져오기"에서 읽기 전용으로만 사용
  seating: {
    apiKey: "AIzaSyCbHwOifJ_ajPyxr66uTUpqugDl5GW8tOY",
    authDomain: "quetta-seating.firebaseapp.com",
    projectId: "quetta-seating",
    storageBucket: "quetta-seating.firebasestorage.app",
    messagingSenderId: "804478055238",
    appId: "1:804478055238:web:1513972a9df85405f7ab47",
  },
  //  · textbook: 교재 입고 원본(quetta-textbook, 실시간 DB). "교재 입고 원본 데이터 가져오기"에서 읽기 전용으로만 사용
  textbook: {
    apiKey: "AIzaSyCcs2qaSzYUArauolD1GDCQLSZVdkqCzkY",
    authDomain: "quetta-textbook.firebaseapp.com",
    projectId: "quetta-textbook",
    databaseURL: "https://quetta-textbook-default-rtdb.asia-southeast1.firebasedatabase.app",
    appId: "1:897430870172:web:3f9f4196dd6036a6ce7559",
  },
  //  · forest: 노동숲(workers-forest). 홈의 "이번 주 교무 일정"에서 읽기 전용으로만 사용
  forest: {
    apiKey: "AIzaSyCO8sBUNHVxUWcxATzF-aH1jw2T58soMHQ",
    authDomain: "workers-forest.firebaseapp.com",
    projectId: "workers-forest",
    storageBucket: "workers-forest.firebasestorage.app",
    messagingSenderId: "939967968083",
    appId: "1:939967968083:web:1568dc80234631618827a6",
  },
  //  · subjectChange: 과목 변경 전용 프로젝트(quetta-subject-change). 설정·처리·담임 화면이 읽고 씀
  //    값은 Firebase 콘솔 > 프로젝트 설정 > 내 앱(웹)에서 복사. 비밀 키 아님 (API 키 HTTP referrer 제한 필수)
  subjectChange: {
    apiKey: "AIzaSyCPXJwBQ-hVksCF5IvX94YMN1bibzbP5bc",
    authDomain: "quetta-subject-change.firebaseapp.com",
    projectId: "quetta-subject-change",
    storageBucket: "quetta-subject-change.firebasestorage.app",
    messagingSenderId: "10703872825",
    appId: "1:10703872825:web:f1dd28f38af1b29d1d3ee8",
  },
  enroll: {
    apiKey: "AIzaSyAtIteJqFLAjZk-OOaj3nkkZVD77vYFZ4o",
    authDomain: "quetta-2ea94.firebaseapp.com",
    projectId: "quetta-2ea94",
    storageBucket: "quetta-2ea94.firebasestorage.app",
    messagingSenderId: "742368924282",
    appId: "1:742368924282:web:db7dabb31ff08ea97521c3"
  },
};

// 사이드바 메뉴 (DSA 처럼 그룹 제목 + 메뉴 + 펼침 하위 메뉴)
//  · { group: "제목" }                 → 작은 그룹 제목
//  · { id, label, icon, ready, loader } → 메뉴 하나
//  · { label, icon, children: [...] }   → 펼침 메뉴 (하위 항목은 id/label/ready/loader)
// ready:false 인 항목은 "준비 중"으로 비활성 표시됩니다.
// hidden:true 인 항목은 사이드바에 보이지 않고 다른 화면의 버튼으로만 들어갑니다.
// 권한: 메뉴 ID(또는 perm)가 계정의 menus 에 있어야 보입니다. adminOnly 는 관리자만.
//       also: [다른 메뉴 ID] 가 있으면 그 권한으로도 들어올 수 있습니다.
// 새 모듈을 이식하면 loader 를 채우고 ready:true 로 바꾸면 됩니다.
// 전입신고 하위 화면은 모두 modules/transfer.js 하나에서 page 이름으로 나눠 그림
// 과목 변경 화면은 모두 modules/subject-change.js 하나에서 page 이름으로 나눠 그림
const scPage = (page) => () => import("../modules/subject-change.js").then((m) => ({ mount: (el, ctx) => m.mount(el, ctx, page) }));
const tfPage = (page) => () => import("../modules/transfer.js").then((m) => ({ mount: (el, ctx) => m.mount(el, ctx, page) }));
export const menu = [
  { id: "home",        label: "홈",        icon: "house",              ready: true,  loader: () => import("../modules/home.js") },
  { group: "인원관리" },
  { id: "enroll",        label: "등록현황",        icon: "clipboard-list", ready: true, loader: () => import("../modules/enroll.js") },
  { id: "enroll-import", label: "등록현황 데이터 가져오기", icon: "download-cloud", ready: true, hidden: true, perm: "enroll", loader: () => import("../modules/enroll-import.js") },
  { id: "class-assign", label: "반배정",    icon: "shuffle",         ready: true, loader: () => import("../modules/class-assign.js") },
  // 전입신고: 'transfer' = 교무(전체 반·설정) / 'transfer-class' = 담임(계정의 담당 반만, 보안 규칙으로도 막음)
  { label: "전입신고", icon: "home", children: [
    { id: "transfer",          label: "현황판",         ready: true, also: ["transfer-class"], grantLabel: "전입신고 (교무: 전체 반·설정)", loader: tfPage("board") },
    { id: "transfer-students", label: "학생 관리",      ready: true, perm: "transfer", also: ["transfer-class"], loader: tfPage("students") },
    { id: "transfer-schedule", label: "전입신고 스케줄", ready: true, perm: "transfer", also: ["transfer-class"], loader: tfPage("schedule") },
    { id: "transfer-suneung",  label: "수능 원서접수",  ready: true, perm: "transfer", also: ["transfer-class"], loader: tfPage("suneung") },
    { id: "transfer-vehicle",  label: "원서접수 차량",  ready: true, perm: "transfer", also: ["transfer-class"], loader: tfPage("vehicle") },
    { id: "transfer-docs",     label: "전입신고 서류",  ready: true, perm: "transfer", also: ["transfer-class"], loader: tfPage("docs") },
    { id: "transfer-settings", label: "명단·반·서류 설정", ready: true, perm: "transfer", loader: tfPage("settings") },
    // 계정 관리에서 고르는 '담임' 권한 (사이드바에는 안 나옴)
    { id: "transfer-class",    label: "담임 (담당 반만)", ready: false, grantOnly: true, grantLabel: "전입신고 (담임: 담당 반만)" },
  ] },
  { group: "수업운영" },
  { id: "seating",     label: "모의고사 좌석", icon: "armchair",           ready: true, loader: () => import("../modules/seat.js") },
  { id: "seat-import", label: "모의고사 좌석 원본 데이터 가져오기", icon: "download-cloud", ready: true, hidden: true, adminOnly: true, loader: () => import("../modules/seat-import.js") },
  { id: "scholarship", label: "장학 관리", icon: "award",              ready: true, loader: () => import("../modules/scholarship.js") },
  { id: "schol-import", label: "장학 관리 데이터 가져오기", icon: "download-cloud", ready: true, hidden: true, adminOnly: true, loader: () => import("../modules/schol-import.js") },
  { label: "교재 입고", icon: "package-check", children: [
    { id: "textbook",      label: "입고 확인", ready: true, loader: () => import("../modules/textbook.js") },
    // 배부현황: 'textbook-dist' 권한(CM용, 배부 칸만 수정) 또는 교재 입고 전체 권한('textbook')으로 들어옴
    { id: "textbook-dist", label: "배부현황",  ready: true, also: ["textbook"], loader: () => import("../modules/textbook-dist.js") },
  ] },
  { id: "textbook-import", label: "교재 입고 원본 데이터 가져오기", icon: "download-cloud", ready: true, hidden: true, adminOnly: true, loader: () => import("../modules/textbook-import.js") },
  { id: "lecture",     label: "특강 관리", icon: "presentation",       ready: false },
  // 과목 변경: 처리·설정 = 교무 관리자 전원(행정실) / 담임 = 'sc-homeroom' 권한 (실제 차단은 과목 변경 프로젝트의 보안 규칙)
  { label: "과목 변경", icon: "repeat", children: [
    { id: "sc",          label: "처리",  ready: true,  adminOnly: true, loader: scPage("process") },
    { id: "sc-homeroom", label: "담임",  ready: true,  grantLabel: "과목 변경 (담임)", loader: scPage("homeroom") },
    { id: "sc-settings", label: "설정",  ready: true, adminOnly: true, loader: scPage("settings") },
  ] },
  { group: "유틸리티" },
  { id: "cert",        label: "증명서 발급", icon: "file-badge",       ready: true, loader: () => import("../modules/cert.js") },
  { id: "cert-import", label: "증명서 기존 이력 가져오기", icon: "download-cloud", ready: true, hidden: true, perm: "cert", loader: () => import("../modules/cert-import.js") },
  { id: "sms",         label: "연간 발송 문자", icon: "message-square", ready: true, loader: () => import("../modules/sms.js") },
  { group: "설정" },
  { id: "accounts",    label: "계정 관리", icon: "users",              ready: true, adminOnly: true, loader: () => import("../modules/accounts.js") },
  { id: "settings",    label: "연결 설정", icon: "link",               ready: true, adminOnly: true, loader: () => import("../modules/settings.js") },
];

// 라우터용: 펼침 메뉴의 하위 항목까지 한 줄로 편 목록 (상위 그룹·메뉴 이름 포함)
export const flatMenu = (() => {
  const out = [];
  let group = null;
  for (const m of menu) {
    if (m.group) { group = m.group; continue; }
    if (m.children) m.children.forEach((c) => out.push({ ...c, group, parent: m.label }));
    else out.push({ ...m, group });
  }
  return out;
})();

// ── 권한 ──
// 계정 문서(qsa_admins/이메일): { name, dept, role: "admin"|"member", menus: [메뉴 ID…] }
// 화면에서의 숨김은 안내용이고, 실제 데이터 차단은 firestore.rules 가 같은 기준으로 합니다.
export const permOf = (item) => item.perm || item.id;

export function canSee(profile, item) {
  if (!profile || !item) return false;
  if (item.id === "home") return true;
  if (profile.role === "admin") return true;
  if (item.adminOnly) return false;
  const mine = profile.menus || [];
  return mine.includes(permOf(item)) || (item.also || []).some((p) => mine.includes(p));
}

// 계정 관리에서 체크박스로 줄 수 있는 메뉴 (홈·숨김·관리자 전용 제외, 준비 중 포함)
//  · 같은 권한(perm)을 쓰는 하위 메뉴는 하나로 묶고, grantLabel 이 있으면 그 이름으로 보여 줌
export const grantableMenus = flatMenu.filter((m) => m.id !== "home" && !m.hidden && !m.adminOnly)
  .filter((m, i, arr) => arr.findIndex((x) => permOf(x) === permOf(m)) === i);
export const grantLabelOf = (m) => m.grantLabel || (m.parent ? `${m.parent} › ${m.label}` : m.label);
