// 과목 변경 신청 화면 엔진 (미리보기 v21 을 옮김: 화면·동작은 그대로, 저장만 Firestore)
//  env = { root: ShadowRoot, role, tab, sid?, getData(), saveData(data), emptyData(), icons() }
//  · 학생 실명·신청 샘플은 들어 있지 않음 (원본 v21 의 seed 는 제거)
//  · document 는 화면이 들어 있는 ShadowRoot 로 가리킴 (QSA 화면과 CSS·id 가 섞이지 않게)
export function createEngine(env) {
const document = {
  getElementById: (id) => env.root.getElementById(id),
  querySelector: (s) => env.root.querySelector(s),
  querySelectorAll: (s) => env.root.querySelectorAll(s),
  addEventListener: (...a) => env.root.addEventListener(...a),
  createElement: (t) => window.document.createElement(t),
  get title() { return ""; }, set title(v) {},
};

/* 과목 변경 신청 — 미리보기 v21 화면을 그대로 옮기고 저장만 Firestore(env.getData/env.saveData)로 바꿈 */
const STORE_KEY = "quetta-subject-change-preview-real-v18"; // v19도 같은 데이터 사용
let ME_STUDENT = env.sid || "";
const HR = {}; // 담임 목록은 설정(수학·L&C 담임 명단)에서 채움
const HR_TYPE = { math: "수학담임", lnc: "L&C담임" };
const hrLabel = (id) => HR[id] ? `${HR_TYPE[HR[id].type]} ${HR[id].name}` : "담임 미지정";
const ROLES = [["student", "학생"], ["homeroom", "담임"], ["admin", "행정실"]];

function seed() { return env.emptyData(); }

let data;
var appReady = false;
function load() {
  data = env.getData() || seed();
  if (env.staffName) data.currentStaff = env.staffName; // 개인 계정: 로그인한 사람
  else try { data.currentStaff = sessionStorage.getItem(STORE_KEY + ":staff") || ""; } catch { data.currentStaff = ""; } // 공용 계정: 이 창에서만 기억
  syncMathHR();
  if (!Array.isArray(data.settings.hiddenCourses)) { // 예전 '숨길 과목'(과목 이름 단위)을 수업 단위로 옮김
    const subs = new Set(data.settings.hiddenSubjects || []);
    data.settings.hiddenCourses = Object.values(data.courses).filter((c) => subs.has(c.subject)).map((c) => c.id);
  }
  if (appReady) refreshConflicts();
}
/* 수학담임 명단: 설정의 이름 목록으로 HR(담임 목록)을 맞춤 */
function syncMathHR() {
  if (!Array.isArray(data.settings.mathTeachers)) data.settings.mathTeachers = Object.values(HR).filter((h) => h.type === "math").map((h) => h.name);
  Object.keys(HR).forEach((k) => { if (HR[k].type === "math") delete HR[k]; });
  data.settings.mathTeachers.forEach((n) => { HR["m-" + n] = { name: n, type: "math" }; });
  // v17: L&C담임 명단도 설정에서 관리
  if (!Array.isArray(data.settings.lncTeachers)) data.settings.lncTeachers = Object.values(HR).filter((h) => h.type === "lnc").map((h) => h.name);
  Object.keys(HR).forEach((k) => { if (HR[k].type === "lnc") delete HR[k]; });
  data.settings.lncTeachers.forEach((n) => { HR["l-" + n] = { name: n, type: "lnc" }; });
}
const splitNames = (t) => [...new Set(String(t).split(/[,\n\t/]+|\s{2,}|\s+(?=[가-힣]{2,4}(?:\s|$))/).map((x) => x.trim()).filter((x) => /^[가-힣A-Za-z&]{2,10}$/.test(x)))];
// 처리 중인 신청은 겹침 경고를 지금 시간표 기준으로 다시 계산 (연속 교시는 하나로 표시)
function refreshConflicts() {
  data.requests.forEach((r) => { if (r.conflicts === null || ["pending_homeroom", "pending_admin", "waitlist"].includes(r.status)) r.conflicts = r.to && data.courses[r.from] && !r.wantVideo && !r.modeChange ? findConflicts(r.student, r.from, r.to) : []; });
}
window.addEventListener("beforeunload", (e) => { if (ui.pDraft) { e.preventDefault(); e.returnValue = ""; } });
function save() { env.saveData(data); }
load();

const validRole = (r) => r === "student" || r === "admin" || r in HR;
const ui = { setTab: "period", formFrom: "", listOpen: null, proxySid: "", ruleId: null, openId: null, sel: new Set(), sort: null, hr: "", mineOpen: false, myFilter: "all", mySearch: "", role: env.role, tab: env.tab || "pending", filter: "all", search: "", flash: null };
const isHR = () => ui.role in HR;
const ACTIVE = ["pending_homeroom", "pending_admin", "waitlist"];

const $app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icons = () => env.icons();
const fmt = (iso) => { if (!iso) return ""; const d = new Date(iso); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const fmtDay = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };
const banLetter = (sid) => { const b = data.students[sid]?.ban || ""; return b.includes("-") ? b : b.charAt(0); };
/* v20: 규칙의 대상 반 — 'O'(O반 전체) 또는 'O3'(세부 반) */
const banOk = (rule, sid) => !(rule.bans || []).length || rule.bans.includes(data.students[sid]?.ban) || rule.bans.includes(banLetter(sid));
const banText = (bans) => (bans || []).map((b) => (b.length === 1 ? `${b}반 전체` : `${b}반`)).join(", ");
const mathOf = (sid) => data.settings.classMath[banLetter(sid)] || "";
const homeroomFor = (sid, route) => (route === "math" ? mathOf(sid) || data.students[sid].lnc : data.students[sid].lnc);
const isVideo = (sid, cid) => (data.students[sid].video || []).includes(cid);
const DEFAULT_BLOCK = "이 수업은 변경 신청 대상이 아닙니다. 행정실에 문의하세요.";
const blockDefault = () => data.settings.noBundleMsg || DEFAULT_BLOCK;
const DEFAULT_SAMETIME = "지금은 같은 시간대 수업으로만 바꿀 수 있어요. 같은 시간에 열린 다른 수업이 없습니다.";
const sameTimeMsg = () => data.settings.sameTimeMsg || DEFAULT_SAMETIME;
const sameSlots = (a, b) => { const x = data.courses[a].slots.map(([d, p]) => d + p).sort().join(), y = data.courses[b].slots.map(([d, p]) => d + p).sort().join(); return x === y; };
/* ───── 도움말 풍선: ? 아이콘에 마우스를 올리거나 누르면 설명 ───── */
const HELP = {
  dsa: ["DSA 먼저 처리", "이 사이트는 학생·담임·행정실 사이의 승인 소통 도구입니다. 여기서 승인해도 수강 데이터는 바뀌지 않으니, <b>DSA에서 먼저 처리한 뒤</b> 승인을 누르세요. 학생에게는 '디멤버에 반영됨'으로 안내됩니다."],
  features: ["기능 설정", "사이트 전체에 적용되는 기능을 켜고 끄는 곳입니다. 스위치 아래 설명이 지금 상태에서 어떻게 동작하는지 알려줍니다. 기간·과목별 규칙은 '신청 기간'에서 정합니다."],
  nowRules: ["지금 적용 중인 신청 규칙", "오늘 날짜에 열려 있는 신청 기간과, 그 기간에 받는 신청을 요약해서 보여줍니다. 고치려면 '신청 기간' 메뉴로 가세요."],
  period: ["신청 기간", "학생이 '언제', '무엇을' 신청할 수 있는지 정하는 곳입니다. 기간 하나에 여러 신청 규칙을 넣을 수 있습니다.<br>예) '6월 영어' 기간: 6/1~6/30, 영어 수업만 영상 전환·자습 전환 받기"],
  periodState: ["열고 닫기", "<b>날짜대로</b>: 시작일~종료일 사이에만 학생에게 열립니다.<br><b>지금 열기</b>: 날짜와 상관없이 지금 열립니다.<br><b>닫기</b>: 날짜와 상관없이 닫힙니다. 미리 만들어 둘 때 씁니다."],
  periodCopy: ["기간 복사", "이 기간을 규칙까지 통째로 복사합니다. 내년에 날짜만 바꿔 다시 쓸 때 편합니다. 복사본은 '닫기' 상태로 만들어져 실수로 열리지 않습니다."],
  rule: ["신청 규칙", "카드 한 장 = '이 기간에, 이 과목은, 이런 신청을, 이렇게 승인한다'는 규칙 하나입니다. 카드를 누르면 아래로 펼쳐져 수정할 수 있습니다."],
  kind: ["무엇을 받나요?", "<b>수업 변경</b>: 같은 과목의 다른 선생님·시간 수업으로 바꿉니다.<br><b>영상 전환</b>: 같은 수업을 퀀텀 영상으로 듣습니다.<br><b>자습 전환</b>: 그 수업 대신 자습합니다."],
  ruleBundles: ["어떤 과목?", "이 신청을 받을 과목 묶음을 고릅니다. 묶음은 '과목 묶음' 메뉴에서 만들고 수업을 넣습니다."],
  approval: ["누가 승인하나요?", "<b>담임 승인 → 행정실</b>: 담임이 먼저 승인한 뒤 행정실이 최종 처리합니다.<br><b>행정실 바로</b>: 담임을 거치지 않습니다.<br>어느 담임(수학/L&C)에게 갈지는 '과목 묶음'에서 정합니다."],
  extras: ["추가 조건", "필요할 때만 켜는 조건입니다. 아무것도 안 켜면 고른 과목의 모든 학생이 신청할 수 있습니다."],
  proxyOnly: ["선생님·행정실만 등록", "학생 화면에는 보이지 않고, 담임·행정실이 '직접 등록' 탭에서만 신청을 올릴 수 있습니다.<br>예) 학기초 영상·자습은 선생님이 판단해서 등록"],
  sameTime: ["같은 시간대 수업만", "지금 듣는 수업과 요일·교시가 똑같은 수업으로만 바꿀 수 있습니다. 학기초에 시간표가 흔들리지 않게 할 때 씁니다."],
  limits: ["신청 개수 제한", "한 학생이 이 규칙으로 신청할 수 있는 과목 수를 정합니다.<br>예) 국어 그룹(독서·문학·국어 선택) 1과목, 수학 그룹 1과목, 탐구 1과목, 전체 최대 3과목"],
  listId: ["대상 학생", "'대상 명단'에 올린 학생에게만 이 신청이 보입니다.<br>예) 성적 조건을 만족한 학생 명단"],
  videoScope: ["영상으로 바꿀 수 있는 수업", "<b>영상 허용한 수업만</b>: '수업 상태' 메뉴에서 '영상 허용'을 켠 수업만 고를 수 있습니다.<br><b>고른 과목 전체</b>: 수업별 설정과 상관없이 모두 고를 수 있습니다."],
  prereq: ["영상으로 바꾼 수업만", "지정한 기간에 영상 전환이 승인된 수업만 수업 변경을 신청할 수 있게 합니다.<br>예) 9월에 영상으로 바꾼 수업의 선생님만 바꾸기"],
  except: ["이 수업만 승인 방법 다르게", "위에서 정한 승인 방법과 반대로 처리할 수업입니다.<br>예) '행정실 바로'인데 수학 ㉠반 수업만 담임 승인을 거치게"],
  ruleCopy: ["규칙 복사", "이 규칙 카드 하나를 같은 기간이나 다른 기간에 그대로 복사합니다."],
  bundle: ["과목 묶음", "<b>서로 바꿀 수 있는 수업들의 모임</b>입니다. 수업 변경은 같은 묶음 안에서만 됩니다.<br>예) '영어' 묶음에 영어 수업들을 넣으면 영어 수업끼리만 바꿀 수 있습니다.<br>묶음 순서는 학생 화면의 수업 목록 순서가 됩니다. 수업을 넣고 빼는 건 아래 '수업 목록'에서 합니다."],
  bundleRoute: ["보낼 담임", "이 묶음 신청을 승인할 담임입니다.<br><b>수학담임</b>: '담임·담당자 › 반별 수학담임'에서 정한 선생님<br><b>L&C담임</b>: 시간표 시트에 적힌 선생님"],
  numbered: ["선택1, 선택2로 보이기", "학생 화면 표시만 바뀝니다. 탐구처럼 한 묶음에서 두 수업을 들으면 '탐구 선택1', '탐구 선택2'로 나눠 보입니다."],
  blockMsg: ["신청 안 받을 때 문구", "지금 열린 신청 기간에 이 묶음이 없을 때, 학생이 수업을 누르면 보이는 안내입니다. 비우면 '안내 문구' 메뉴의 기본 문구가 나옵니다."],
  unassigned: ["묶음이 없는 수업", "어느 묶음에도 들어가지 않은 수업은 학생이 변경 신청을 할 수 없습니다. 특강처럼 변경을 받지 않는 수업은 그대로 두면 됩니다."],
  classTable: ["수업 목록", "시간표에서 불러온 모든 수업입니다. 한 줄에서 그 수업의 설정을 모두 정합니다.<br><b>묶음</b>: 어느 묶음에 넣을지<br><b>접수 상태</b>: 자리 상황<br><b>영상 허용</b>: 영상(퀀텀)으로도 신청 가능<br><b>학생에게 보이기</b>: 끄면 학생 화면에서 숨김<br>한국사처럼 과목 전체를 숨기려면 검색한 뒤 '모두 숨기기'를 누르세요."],
  clsBundle: ["묶음", "수업을 어느 묶음에 넣을지 고릅니다. 수업 변경은 같은 묶음 안에서만 됩니다. '묶음 없음'인 수업은 변경 신청을 받지 않습니다."],
  clsVideo: ["영상 허용", "켜면 학생이 이 수업을 영상(퀀텀) 수강으로도 신청할 수 있습니다. 신청 기간 규칙에서 '고른 과목 전체'로 정한 경우에는 이 스위치와 상관없이 허용됩니다."],
  status: ["수업 상태", "수업마다 자리 상황과 영상 허용을 정합니다.<br><b>접수 중</b>: 평소대로<br><b>라이브만</b>: 현장 마감, 라이브로 배정<br><b>마감·대기</b>: 대기 신청으로만 받음<br><b>영상 허용</b>: 학생이 이 수업을 영상(퀀텀)으로도 신청 가능"],
  list: ["대상 명단", "특정 학생만 신청할 수 있게 할 때 쓰는 학생 목록입니다. 예) 성적 조건 충족 학생.<br>만든 뒤 '신청 기간 › 규칙 카드 › 추가 조건 › 대상 학생'에서 고릅니다.<br><b>사용 스위치</b>를 끄면 명단 조건이 잠시 빠져서, 그 규칙은 전체 학생에게 열립니다. 명단과 연결은 그대로 남아 다시 켜면 바로 적용됩니다."],
  cross: ["다른 담임 과목 등록", "예) L&C담임이 학생의 수학 수업 변경을 '직접 등록'할 때, 수학담임 승인을 받을지 정합니다."],
  accounts: ["담임 계정 연결", "선생님은 구글 계정으로 로그인합니다. 여기 연결된 계정만 들어올 수 있고, 연결된 이름으로 배정된 신청만 보입니다."],
  mathTeachers: ["수학담임 명단", "위 표의 '수학담임' 선택 목록에 나오는 선생님입니다. 새 선생님을 추가하거나, 그만둔 선생님을 지웁니다. 지우면 그 선생님이 맡던 반은 '미지정'이 됩니다. L&C담임은 시간표 시트에서 자동으로 읽어서 여기서 관리하지 않습니다."],
  classMath: ["반별 수학담임", "학생의 반 코드로 수학담임을 정합니다. 정규는 첫 글자(X1 → X반), 윈터처럼 반 이름에 -가 있으면 반 이름 전체(1-1W)로 정합니다. 수학 묶음 신청은 여기서 정한 선생님에게 갑니다. 비어 있는 반(윈터스쿨 등)은 그 학생의 L&C담임에게 갑니다."],
  staff: ["행정실 처리 담당자", "행정실 승인 화면의 '처리 담당자'에 나오는 명단입니다. 누가 처리했는지 이력에 남기기 위해 씁니다."],
  hidden: ["학생에게 보이기", "끄면 그 수업이 학생 화면의 수업 목록과 신청 목록에서 빠집니다. 시간 겹침 확인에는 계속 쓰입니다."],
  texts: ["학생 안내 문구", "학생 화면에 보이는 문구를 고칩니다. 맨 위 안내, 신청 기간이 아닐 때, 유의사항, 신청 안 받는 수업 안내가 있습니다."],
  phrases: ["기본 고정문구", "의견란 위 버튼으로 나오는 자주 쓰는 문구입니다. 각자 '내 고정문구'를 고치기 전까지 이 문구가 기본으로 들어갑니다."],
};
const helpIcon = (k) => (HELP[k] ? `<button type="button" class="help" data-help="${k}" aria-label="${esc(HELP[k][0])} 도움말">?</button>` : "");
function showHelp(btn, pin) {
  const pop = document.getElementById("helpPop"); const h = HELP[btn.dataset.help]; if (!h) return;
  pop.innerHTML = `<b>${h[0]}</b><div>${h[1]}</div>`; pop.hidden = false; pop.dataset.pin = pin ? "1" : "";
  const r = btn.getBoundingClientRect(), w = Math.min(320, window.innerWidth - 24);
  pop.style.width = w + "px";
  pop.style.left = Math.max(12, Math.min(window.innerWidth - w - 12, r.left + r.width / 2 - w / 2)) + "px";
  const below = r.bottom + 8 + pop.offsetHeight < window.innerHeight;
  pop.style.top = (below ? r.bottom + 8 : r.top - pop.offsetHeight - 8) + "px";
}
const hideHelp = () => { const p = document.getElementById("helpPop"); if (p) { p.hidden = true; p.dataset.pin = ""; } };
document.addEventListener("mouseover", (e) => { const b = e.target.closest(".help"); if (b && matchMedia("(hover: hover)").matches && !document.getElementById("helpPop").dataset.pin) showHelp(b, false); });
document.addEventListener("mouseout", (e) => { const b = e.target.closest(".help"); if (b && !document.getElementById("helpPop").dataset.pin) hideHelp(); });
document.addEventListener("click", (e) => {
  const b = e.target.closest(".help");
  if (b) { e.preventDefault(); e.stopPropagation(); const p = document.getElementById("helpPop"); if (!p.hidden && p.dataset.pin && p.dataset.for === b.dataset.help) hideHelp(); else { showHelp(b, true); p.dataset.for = b.dataset.help; } return; }
  if (!e.target.closest("#helpPop")) hideHelp();
}, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideHelp(); });
window.addEventListener("scroll", () => hideHelp(), { passive: true });
const pageHead = (icon, title, helpKey) => `<div class="set-head"><h2><i data-lucide="${icon}"></i>${title}${helpIcon(helpKey)}</h2></div>`; // 설명은 ? 아이콘 풍선에만

/* ───── 기능 켜고 끄기 (설정 › 기능 설정) ───── */
const FEATURES = [
  { group: "학생 신청 화면", icon: "user-round", items: [
    { key: "otherInput", label: "희망 수업 '기타 (직접 입력)'", on: "희망 수업 목록 맨 아래에 '기타 (직접 입력)'이 나와 학생이 직접 적을 수 있습니다.", off: "목록에 있는 수업만 고를 수 있습니다." },
    { key: "videoWish", label: "수업 변경 때 '영상(퀀텀)' 수강 선택", on: "영상 허용 수업을 고르면 '강의실 / 영상' 중 고를 수 있습니다.", off: "수업 변경은 강의실 수업으로만 신청합니다. (영상 전환 신청 종류와는 별개)" },
    { key: "waitApply", label: "마감 수업에 대기 신청 받기", on: "마감·대기 수업도 고를 수 있고 대기 신청으로 접수됩니다.", off: "마감 수업은 희망 수업 목록에 나오지 않습니다." },
    { key: "conflictWarn", label: "학생에게 시간 겹침 경고 보이기", on: "희망 수업이 다른 수업과 겹치면 경고가 보입니다. (신청은 가능)", off: "학생에게는 경고를 보이지 않습니다. 담임·행정실 화면에는 계속 표시됩니다." },
    { key: "hidePartial", label: "일부 시간만 듣는 수업은 희망 목록에서 숨기기", on: "예: '영어 최은정 (월4)'처럼 다른 수업의 일부 시간만 있는 수업은 숨깁니다.", off: "모든 수업을 그대로 보여줍니다." },
    { key: "studentCancel", label: "학생이 직접 신청 취소", on: "담임 확인 전(또는 대기 중)인 신청은 학생이 취소할 수 있습니다.", off: "학생은 취소할 수 없습니다. 담임·행정실이 반려로 처리합니다." },
    { key: "notice", label: "신청 유의사항 상자", on: "신청하기 버튼 위에 유의사항이 보입니다. (문구는 '문구·화면'에서 수정)", off: "유의사항 상자를 숨깁니다." },
  ] },
  { group: "담임 화면", icon: "user-check", items: [
    { key: "hrBulk", label: "담임 일괄 승인", on: "승인 대기 표에서 여러 건을 체크해 한 번에 승인합니다.", off: "한 건씩만 승인합니다." },
    { key: "hrRetarget", label: "담임이 희망 수업 바꾸기", on: "담임이 학생의 희망 수업을 같은 묶음의 다른 수업으로 바꿀 수 있습니다.", off: "담임은 승인·반려만 합니다." },
    { key: "skippedToHr", label: "담임 승인이 필요 없는 신청도 담임에게 보이기", on: "담임 생략 신청도 담임 '전체 현황'에서 참고로 볼 수 있습니다.", off: "담임 승인이 필요한 신청만 담임에게 보입니다." },
  ] },
  { group: "행정실 화면", icon: "building-2", items: [
    { key: "adminBulk", label: "행정실 일괄 승인", on: "여러 건을 체크해 한 번에 승인합니다. (DSA 확인은 목록 전체로 한 번)", off: "한 건씩만 승인합니다." },
    { key: "dsaConfirm", label: "승인할 때 DSA 처리 확인 체크 필수", on: "'DSA에서 처리 완료했습니다'에 체크해야 승인됩니다. (권장)", off: "확인창만 뜨고 체크 없이 승인됩니다." },
    { key: "staffRequired", label: "처리 담당자 선택 필수", on: "담당자를 고르지 않으면 승인·반려가 막힙니다.", off: "고르지 않으면 이력에 '행정실'로만 남습니다." },
    { key: "hold", label: "보류 (대기자 목록)", on: "'보류' 버튼과 '대기자' 탭을 씁니다.", off: "보류 버튼과 대기자 탭을 숨깁니다." },
    { key: "adminRetarget", label: "행정실이 희망 수업 바꾸기", on: "행정실이 학생의 희망 수업을 바꿀 수 있습니다.", off: "행정실은 승인·반려만 합니다." },
  ] },
  { group: "담임·행정실 공통", icon: "users", items: [
    { key: "rejectComment", label: "반려할 때 학생에게 보낼 의견 필수", on: "의견을 적지 않으면 반려되지 않습니다.", off: "의견 없이도 반려할 수 있습니다." },
    { key: "priorHistory", label: "같은 과목 이전 신청 이력 보이기", on: "신청 상세에 같은 과목의 이전 신청(재신청 여부)이 보입니다.", off: "이전 신청 이력을 숨깁니다." },
  ] },
];
const FEATURE_DEFAULT = Object.fromEntries(FEATURES.flatMap((g) => g.items.map((i) => [i.key, true])));
// v15: 안전장치·늘 쓰는 기능은 스위치 없이 항상 켜짐
const FIXED_ON = new Set(["dsaConfirm", "staffRequired", "rejectComment", "conflictWarn", "studentCancel", "priorHistory", "hrBulk", "adminBulk", "hidePartial"]);
const F = (k) => FIXED_ON.has(k) || ((data.settings.features || {})[k] ?? FEATURE_DEFAULT[k]);
const staffName = () => data.currentStaff || "행정실";
const KIND_LABEL = { teacher: "수업 변경", video: "영상 전환", study: "자습 전환", vswap: "영상 수업 교체" };
const AREAS = ["국어", "수학", "영어", "탐구", "한국사", "논술", "기타"];
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
function periodState(p) {
  if (p.force === "open") return { on: true, label: "수동으로 열림", tone: "ok" };
  if (p.force === "closed") return { on: false, label: "수동으로 닫힘", tone: "mute" };
  const t = todayStr();
  if (t < p.start) return { on: false, label: "예정", tone: "wait" };
  if (t > p.end) return { on: false, label: "종료", tone: "mute" };
  return { on: true, label: "운영 중", tone: "ok" };
}
/* 신청 기간 초안: 화면에서 고친 내용은 ui.pDraft 에만 담기고, '저장'을 눌러야 실제 설정에 반영 */
const PER = () => ui.pDraft || data.settings.periods || [];
function editP() { if (!ui.pDraft) ui.pDraft = JSON.parse(JSON.stringify(data.settings.periods || [])); return ui.pDraft; }
const badPeriod = (P) => (P || []).find((p) => !p.start || !p.end || p.start > p.end);
function commitP() { if (!ui.pDraft) return false; const bad = badPeriod(ui.pDraft); if (bad) { toast(`'${bad.name}' 기간의 시작일이 종료일보다 늦습니다. 날짜를 고친 뒤 저장해 주세요.`, "no"); return "bad"; } load(); data.settings.periods = ui.pDraft; ui.pDraft = null; save(); return true; }
const findRule = (id) => { for (const p of data.settings.periods || []) { const r = p.rules.find((x) => x.id === id); if (r) return { ...r, period: p }; } return null; };
/* 대상 학생 명단 (성적 조건 등) */
const listOf = (id) => (data.settings.lists || []).find((l) => l.id === id);
const inList = (id, sid) => !!listOf(id)?.ids.includes(sid);
const listOn = (id) => listOf(id) && listOf(id).enabled !== false; // 명단을 꺼두면 그 조건은 적용 안 됨 (전체 학생)
function rulesFor(sid, proxy, dedupe = true) {
  const list = (data.settings.periods || []).filter((p) => periodState(p).on)
    .flatMap((p) => p.rules.map((r) => ({ ...r, period: p })))
    .filter((r) => (proxy || !r.proxyOnly) && (!r.listId || !listOn(r.listId) || inList(r.listId, sid)) && banOk(r, sid) && (r.kind === "vswap" ? vswapPool(r).length : r.bundles.length));
  if (proxy || !dedupe) return list;
  return list.filter((r, i) => list.findIndex((x) => x.kind === r.kind) === i); // 학생에게는 같은 종류를 하나로
}
const areaOf = (cid) => bundleOf(cid)?.area || "기타";
function needHomeroom(rule, from, to) {
  let need = rule.approval === "homeroom";
  if ((rule.except || []).some((c) => c === from || c === to)) need = !need; // 예외 수업 (예: 수학 ㉠반)
  return need;
}
/* 이 규칙에서 바꿀 수업으로 고를 수 있는지: { ok, why } */
/* v18: 영상 수업 교체 범위 = ②에서 고른 과목의 모든 수업 (예전 수업 목록 방식도 읽음) */
const vswapPool = (rule) => [...new Set([...(rule.bundles || []).flatMap((bid) => data.settings.bundles.find((b) => b.id === bid)?.courses || []), ...(rule.pool || [])])].filter((c) => data.courses[c]);
/* v18: 영상 수업 개수 (이미 영상 + 처리 중인 영상 신청) */
/* v19: 이미 듣는 과목인지 (바꿀 수업 자신은 빼고 비교). 같은 과목명이거나, 선택1·2로 나누지 않는 같은 묶음이면 '이미 듣는 과목' */
function takesSubject(sid, cid, except) {
  const c = data.courses[cid], b = bundleOf(cid);
  return data.students[sid].courses.some((id) => id !== except && data.courses[id] && (data.courses[id].subject === c.subject || (b && !b.numbered && b.courses.includes(id))));
}
const vswapTargets = (sid, rule, from) => { const fb = bundleOf(from); return vswapPool(rule).filter((id) => !data.students[sid].courses.includes(id) && !isHidden(id) && !isVideoOnly(id) && !takesSubject(sid, id, from) && (!rule.vswapSame || (fb && fb.courses.includes(id)))); };
/* 이 학생에게 걸린 영상 최대 개수 (열린 영상 전환 규칙 중 가장 작은 값, 없으면 0) */
const videoCap = (sid) => { const caps = rulesFor(sid, true, false).filter((r) => r.kind === "video" && r.videoMax).map((r) => r.videoMax); return caps.length ? Math.min(...caps) : 0; };
const videoCount = (sid) => (data.students[sid].video || []).length + data.requests.filter((r) => r.student === sid && ACTIVE.includes(r.status) && (r.modeChange === "영상" || (r.wantVideo && !r.videoOnly && !isVideo(sid, r.from)))).length;
function fromCheck(sid, rule, id) {
  const st = data.students[sid];
  if (rule.kind === "vswap") { // 영상 수업 1:1 교체: 지금 영상으로 듣는 수업만, 개수는 그대로 유지
    if (!isVideo(sid, id) || !vswapPool(rule).includes(id)) return null;
    if (data.requests.some((r) => r.student === sid && r.from === id && ACTIVE.includes(r.status))) return { ok: false, why: "진행 중인 신청 있음" };
    if (!vswapTargets(sid, rule, id).length) return { ok: false, why: "바꿀 수 있는 수업이 없음 (고른 과목을 이미 모두 듣는 중)" };
    return { ok: true };
  }
  const b = bundleOf(id);
  if (!b || !rule.bundles.includes(b.id)) return null; // 대상 아님 → 목록에서 뺌
  if (rule.prereq) {
    const done = data.requests.some((r) => r.student === sid && r.status === "approved" && r.kind === "video" && r.periodId === rule.prereq && r.to === id);
    if (!done || !isVideo(sid, id)) return null;
  }
  if (data.requests.some((r) => r.student === sid && r.from === id && ACTIVE.includes(r.status))) return { ok: false, why: "진행 중인 신청 있음" };
  if (data.requests.some((r) => r.student === sid && r.from === id && r.status === "approved" && r._sheetPending)) return { ok: false, why: "승인된 변경이 디멤버에 반영되는 중" };
  if (ui.role in HR && ui.role !== "student" && (data.settings.crossProxy || "ask") === "hide" && homeroomFor(sid, b.route) !== ui.role) return null; // 다른 담임 과목은 안 보이기
  if (rule.kind === "video") {
    if (isVideo(sid, id)) return { ok: false, why: "이미 영상 수강" };
    if (rule.videoScope !== "all" && !videoOk(id)) return { ok: false, why: "영상 신청을 받지 않는 수업" };
    if (rule.videoMax && videoCount(sid) >= rule.videoMax) return { ok: false, why: `영상 수업은 최대 ${rule.videoMax}개까지 (지금 ${videoCount(sid)}개)` };
  }
  if (rule.limits?.on) { // 신청 개수 제한: 그룹마다 최대 n과목, 전체 최대 n과목
    const mine = data.requests.filter((r) => r.student === sid && r.ruleId === rule.id && !["cancelled", "rejected_homeroom", "rejected_admin"].includes(r.status));
    if (rule.limits.total && mine.length >= rule.limits.total) return { ok: false, why: `최대 ${rule.limits.total}과목까지 신청할 수 있음` };
    const g = (rule.limits.groups || []).find((x) => x.bundles.includes(b.id));
    if (g && mine.filter((r) => g.bundles.includes(r.bundleId)).length >= (g.max || 1)) return { ok: false, why: `${g.name}에서 이미 ${g.max || 1}과목 신청함` };
  }
  return { ok: true };
}
function ruleSummary(rule, forStudent = false) {
  if (rule.kind === "video" && rule.videoMax && forStudent) { /* 아래 일반 요약에 덧붙임 */ }
  if (rule.kind === "vswap") return forStudent ? ["지금 영상 수업 하나를 다른 영상 수업으로 바꿔요 (영상으로만 수강, 개수 그대로)"] : [`대상: ${rule.bundles.map((id) => data.settings.bundles.find((b) => b.id === id)?.name).filter(Boolean).join(", ") || "없음"}`, "영상만", rule.approval === "homeroom" ? "담임 승인 후 행정실" : "행정실에서 바로 확인"];
  const names = rule.bundles.map((id) => data.settings.bundles.find((b) => b.id === id)?.name).filter(Boolean);
  const bits = [`대상: ${names.join(", ") || "없음"}`, rule.approval === "homeroom" ? "담임 승인 후 행정실" : "행정실에서 바로 확인"];
  if ((rule.except || []).length) bits.push(`${rule.except.map((c) => label(c)).join(", ")}만 ${rule.approval === "homeroom" ? "담임 생략" : "담임 승인 필요"}`);
  if (rule.sameTime) bits.push("같은 시간대 수업만");
  if (rule.limits?.on) bits.push([...(rule.limits.groups || []).map((g) => `${g.name} ${g.max || 1}과목`), rule.limits.total ? `전체 최대 ${rule.limits.total}과목` : ""].filter(Boolean).join(", "));
  if (rule.listId) bits.push(listOn(rule.listId) ? `대상: '${listOf(rule.listId)?.name}' 학생만` : `대상: '${listOf(rule.listId)?.name || "명단 없음"}' 명단 꺼짐 → 전체 학생`);
  if (rule.prereq) bits.push(forStudent ? "영상으로 바꾼 수업만" : `'${data.settings.periods.find((p) => p.id === rule.prereq)?.name || ""}'에 영상으로 바꾼 수업만`);
  if (rule.proxyOnly) bits.push("선생님·행정실 직접 등록 전용");
  if (forStudent) return bits.slice(2).filter((t) => !t.startsWith("대상: '") && !t.includes("만 담임")); // 학생에게는 대상 묶음·승인 경로를 보여주지 않음
  return bits;
}
const isHidden = (cid) => (data.settings.hiddenCourses || []).includes(cid); // 학생 화면에서 숨긴 수업
/* 학생 수업을 설정의 묶음 순서대로 묶음. 숨긴 과목은 빼고, 묶음 없는 수업은 맨 뒤 "기타" */
function groupedCourses(ids) {
  const shown = ids.filter((id) => !isHidden(id));
  const out = [];
  data.settings.bundles.forEach((b) => {
    const ids = shown.filter((id) => b.courses.includes(id)).sort((x, y) => slotKey(x) - slotKey(y));
    if (!ids.length) return;
    // '선택 번호' 묶음(예: 탐구)은 시간순으로 "탐구 선택1, 탐구 선택2"처럼 나눠 보여줌
    if (b.numbered && ids.length > 1) ids.forEach((id, i) => out.push({ name: `${b.name} 선택${i + 1}`, ids: [id] }));
    else out.push({ name: b.name, ids });
  });
  const rest = shown.filter((id) => !bundleOf(id)).sort((a, b) => slotKey(a) - slotKey(b));
  if (rest.length) out.push({ name: "기타", ids: rest });
  return out;
}
const DAY_ORDER = "월화수목금토일";
/* 일부 시간만 듣는 수업: 같은 과목·선생님 수업의 시간 일부만 있는 경우 (예: 영어 최은정 월4 ⊂ 월3·4) → 희망 수업 목록에서 숨김 */
const isPartial = (id) => {
  const c = data.courses[id]; const mine = new Set(c.slots.map(([d, p]) => d + p));
  return Object.values(data.courses).some((o) => o.id !== id && o.subject === c.subject && o.section === c.section &&
    o.slots.length > c.slots.length && [...mine].every((k) => o.slots.some(([d, p]) => d + p === k)));
};
const slotKey = (id) => { const [d, p] = data.courses[id].slots[0] || ["일", 99]; return DAY_ORDER.indexOf(d) * 100 + p; };
const bundleOf = (cid) => data.settings.bundles.find((b) => b.courses.includes(cid));
const label = (id) => { const c = data.courses[id]; return c ? `${c.subject} ${c.section} (${compactSlots(c.slots, true)})` : (id || ""); }; // 항상 요일·교시 표시
const modeText = (r) => (r.modeChange === "영상" ? "현장 → 영상" : r.modeChange === "자습" ? "수업 → 자습" : "영상 → 현장");
const toLabel = (r) => (r.modeChange === "자습" ? `${label(r.to)} (자습 전환)` : r.modeChange ? `${label(r.to)} (수강 방식 ${modeText(r)})` : r.to ? label(r.to) : `기타 (직접 입력): ${r.toText || ""}`);
const COURSE_STATUS = { open: { label: "접수 중", tag: "" }, live: { label: "라이브만", tag: "라이브만" }, closed: { label: "마감·대기", tag: "마감·대기" } };
const courseStatus = (id) => (data.settings.courseStatus || {})[id] || "open";
const videoOk = (id) => !!(data.settings.videoOk || {})[id]; // 행정실 설정: 이 수업을 영상(퀀텀)으로 받는지
const statusTag = (st) => (COURSE_STATUS[st]?.tag ? `<span class="mini ${st === "closed" ? "no" : "wait"}">${COURSE_STATUS[st].tag}</span>` : "");
const waitRank = (r) => 1 + data.requests.filter((x) => x.status === "waitlist" && x.to === r.to && x.heldAt < r.heldAt).length;
const isVideoOnly = (id) => data.courses[id]?.section === "영상"; // 선생님 없는 영상 수업
function compactSlots(slots, short) {
  const byDay = [];
  slots.forEach(([d, p]) => {
    const last = byDay[byDay.length - 1];
    if (last && last.d === d && p === last.to + 1) last.to = p; else byDay.push({ d, from: p, to: p });
  });
  return byDay.map(({ d, from, to }) => short ? `${d}${from}${to > from ? "~" + to : ""}` : `${d} ${from}${to > from ? "~" + to : ""}교시`).join(", ");
}
const slotText = (id) => compactSlots(data.courses[id].slots, false);
const sorted = (arr) => [...arr].sort((a, b) => b.createdAt.localeCompare(a.createdAt)); // 최신순
const oldestFirst = (arr) => [...arr].sort((a, b) => a.createdAt.localeCompare(b.createdAt)); // 오래된 순
const nowISO = () => new Date().toISOString();
const newReqId = () => "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
/* 브라우저 기본 경고창 대신 쓰는 화면 안 경고창 */
function dialog(msg, { cancel = true, okText = "확인", cancelText = "취소", detail = "", check = "" } = {}) {
  return new Promise((res) => {
    const d = document.getElementById("dlg");
    document.getElementById("dlgMsg").textContent = msg;
    document.getElementById("dlgDetail").innerHTML = detail;
    const cw = document.getElementById("dlgCheckWrap"), cb = document.getElementById("dlgCheck");
    cw.hidden = !check; cb.checked = false; document.getElementById("dlgCheckLabel").textContent = check;
    const ok = document.getElementById("dlgOk"), no = document.getElementById("dlgCancel");
    ok.textContent = okText; no.textContent = cancelText; no.hidden = !cancel; d.hidden = false; icons();
    ok.disabled = !!check; cb.onchange = () => { ok.disabled = !cb.checked; };
    (check ? cb : ok).focus();
    const done = (v) => { d.hidden = true; ok.onclick = no.onclick = null; cb.onchange = null; ok.disabled = false; document.onkeydown = null; res(v); };
    ok.onclick = () => done(true); no.onclick = () => done(false);
    document.onkeydown = (e) => { if (e.key === "Escape") done(false); };
  });
}
const confirmBox = (m, okText) => dialog(m, { okText });
const alertBox = (m) => dialog(m, { cancel: false });
function toast(msg, tone = "") { const t = document.createElement("div"); t.className = `toast ${tone}`; t.textContent = msg; document.getElementById("toast").appendChild(t); setTimeout(() => t.remove(), 3200); }

function statusMeta(r) {
  switch (r.status) {
    case "pending_homeroom": return { label: "담임 확인 중", tone: "hr" };
    case "pending_admin": return { label: "행정실 확인 중", tone: "adm" };
    case "waitlist": return { label: `대기 중 (${waitRank(r)}번째)`, tone: "wl" };
    case "approved": return { label: ui.role === "student" ? (r._sheetPending ? "승인 · 디멤버에서 확인" : "디멤버 반영 완료") : "승인 완료 (DSA 처리)", tone: "ok" };
    case "rejected_homeroom": return { label: "담임 반려", tone: "no" };
    case "rejected_admin": return { label: "행정실 반려", tone: "no" };
    default: return { label: "신청 취소", tone: "mute" };
  }
}
const FILTERS = [["all", "전체"], ["pending_homeroom", "담임 확인 중"], ["pending_admin", "행정실 확인 중"], ["waitlist", "대기"], ["approved", "승인 완료 (DSA)"], ["rejected", "반려"], ["cancelled", "취소"], ["skipped", "담임 승인 생략"]];
function matchFilter(r, f) {
  if (f === "all") return true;
  if (f === "skipped") return !!r.skipped;
  if (f === "rejected") return r.status.startsWith("rejected");
  return r.status === f;
}

/* 시간 겹침 확인: 바꿀 수업을 뺀 나머지 수강 수업과 비교 */
function findConflicts(studentId, from, to) {
  if (!data.courses[to]) return [];
  const s = data.students[studentId], target = data.courses[to], out = [];
  s.courses.filter((id) => id !== from && !isVideo(studentId, id)).forEach((id) => { // 영상(퀀텀) 수강은 겹침 계산에서 제외
    const hit = target.slots.filter(([d, p]) => data.courses[id].slots.some(([d2, p2]) => d2 === d && p2 === p));
    if (hit.length) out.push(`${compactSlots(hit, false).replace(/([월화수목금토일]) /g, "$1요일 ")}: 지금 듣는 ${label(id)} 수업과 겹칩니다.`);
  });
  return out;
}
const warnHTML = (list, forStaff) => !list?.length ? "" : `<div class="warn"><i data-lucide="triangle-alert"></i><div><b>${forStaff ? "신청할 때 시간 겹침 경고가 있었습니다" : "시간이 겹치는 수업이 있어요."}</b><ul>${list.map((c) => `<li>${esc(c)}</li>`).join("")}</ul></div></div>`;

const waitingFor = (role) => data.requests.filter((r) => role === "admin" ? r.status === "pending_admin" : (r.homeroom === role && r.status === "pending_homeroom")).length;

/* ───── 전환 바, 앱 바 ───── */
function renderChrome() { /* QSA 머리글을 씀 */ }

function trackHTML(r) {
  const hrNode = r.skipped ? "skipped" : "done";
  const map = {
    pending_homeroom: ["done", "current", "todo"],
    pending_admin: ["done", hrNode, "current"],
    waitlist: ["done", hrNode, "current"],
    approved: ["done", hrNode, "done"],
    rejected_homeroom: ["done", "rejected", "todo"],
    rejected_admin: ["done", hrNode, "rejected"],
    cancelled: ["todo", r.skipped ? "skipped" : "todo", "todo"],
  };
  const st = map[r.status];
  const ic = { done: "check", current: "clock-3", rejected: "x", skipped: "minus", todo: "" };
  const labels = ["신청", r.noHomeroom ? "담임 미지정" : r.skipped ? "담임 승인 생략" : "담임 승인", r.status === "waitlist" ? `대기 ${waitRank(r)}번째` : ui.role === "student" ? "디멤버 반영" : "DSA 처리·승인"];
  return `<div class="track" role="list" aria-label="진행 단계">${labels.map((l, i) =>
    `${i ? `<span class="bar ${["done", "current", "rejected"].includes(st[i]) ? "on" : ""}" aria-hidden="true"></span>` : ""}<span class="node ${st[i]}" role="listitem"><span class="dot">${ic[st[i]] ? `<i data-lucide="${ic[st[i]]}"></i>` : ""}</span><span>${l}</span></span>`).join("")}</div>`;
}
const decisionHTML = (who, d, admin, staff) => !d ? "" : `<div class="decision ${d.result === "approved" ? "ok" : "no"}"><b>${who}${admin && !staff ? "" : " " + esc(d.name)}</b> ${d.result === "approved" ? (admin ? (staff ? "승인 (DSA 처리 확인)" : "승인, 디멤버 반영") : "승인") : "반려"} <span class="muted small">${fmt(d.at)}</span>
  ${d.comment ? `<p>${staff ? '<span class="tag-to">학생에게</span>' : ""}${esc(d.comment)}</p>` : ""}
  ${staff && d.memo ? `<p class="memo"><i data-lucide="lock"></i><span><b>내부 메모</b> ${esc(d.memo)}</span></p>` : ""}</div>`;

function priorHTML(r) {
  const prior = sorted(data.requests.filter((x) => x.id !== r.id && x.student === r.student && x.createdAt < r.createdAt &&
    (x.bundleId ? x.bundleId === r.bundleId : x.subject === r.subject)));
  if (!prior.length) return "";
  return `<div class="prior"><div class="prior-title ${prior.length >= 2 ? "many" : ""}"><i data-lucide="history"></i>이 학생의 ${esc(r.subject)} 이전 신청 ${prior.length}건${prior.length >= 2 ? " (여러 번 변경 신청)" : ""}</div>
    <ul>${prior.map((x) => { const m = statusMeta(x); return `<li><span class="date">${fmtDay(x.createdAt)}</span><span>${esc(label(x.from))} → ${esc(toLabel(x))}</span><span class="mini ${m.tone}">${m.label}</span></li>`; }).join("")}</ul></div>`;
}
const logHTML = (r) => `<details class="log"><summary><i data-lucide="list"></i>처리 이력 ${r.history.length}건</summary><ol>${r.history.map((h) =>
  `<li><span class="t">${fmt(h.at)}</span><b>${esc(h.role)}${h.name ? " " + esc(h.name) : ""}</b> ${esc(h.action)}${h.comment ? `: ${esc(h.comment)}` : ""}${h.memo ? ` <span class="muted">(내부 메모: ${esc(h.memo)})</span>` : ""}</li>`).join("")}</ol></details>`;

/* 행정실 일괄 승인: DSA 처리 확인을 목록 전체에 대해 한 번 받음 */
async function bulkApproveAdmin(ids) {
  if (F("staffRequired") && !data.currentStaff) { await alertBox("처리 담당자를 먼저 선택하세요."); return; }
  const list = ids.map((id) => data.requests.find((x) => x.id === id)).filter(Boolean);
  const noTo = list.filter((r) => !r.to);
  const ok = list.filter((r) => r.to && r.status === "pending_admin");
  if (!ok.length) { await alertBox("승인할 수 있는 신청이 없습니다. 직접 입력한 신청은 희망 수업을 먼저 골라야 합니다."); return; }
  const closed = ok.filter((r) => courseStatus(r.to) === "closed" && defaultMode(r) !== "영상");
  const detail = `<div class="dsa-box"><p>이 사이트에서 승인해도 <b>DSA 데이터는 바뀌지 않습니다.</b> DSA에서 아래 ${ok.length}건을 먼저 처리한 뒤 승인하세요.</p>
    <ol class="bulk-list">${ok.map((r) => { const st = data.students[r.student]; return `<li><b>${esc(r.student)} ${esc(st.name)}</b> ${r.modeChange ? `${esc(label(r.from))} <b>수강 방식만 → ${esc(defaultMode(r))}</b>` : `${esc(label(r.from))} → <b>${esc(label(r.to))}</b> <span class="muted">(${esc(defaultMode(r))})</span>`}${courseStatus(r.to) === "closed" && defaultMode(r) !== "영상" ? ' <span class="mini no">마감</span>' : ""}</li>`; }).join("")}</ol>
    ${noTo.length ? `<p class="small muted">직접 입력한 신청 ${noTo.length}건은 희망 수업을 먼저 골라야 해서 제외됩니다.</p>` : ""}
    ${closed.length ? `<p class="dsa-warn">마감 수업 ${closed.length}건이 포함되어 있습니다. 자리가 확보되었는지 확인하세요.</p>` : ""}
    <p class="small muted">수강 방식은 기본값(학생 희망 또는 현장)으로 배정됩니다. 다르게 배정하려면 줄을 펼쳐 한 건씩 승인하세요.</p></div>`;
  if (!await dialog(`${ok.length}건을 DSA에서 먼저 처리했나요?`, { okText: `${ok.length}건 승인`, detail, check: F("dsaConfirm") ? `DSA에서 위 ${ok.length}건을 모두 처리 완료했습니다.` : "" })) return;
  load();
  let done = 0, skip = 0; const at = nowISO(), name = staffName();
  ok.forEach((r0) => {
    const rr = data.requests.find((x) => x.id === r0.id);
    if (!rr || rr.status !== "pending_admin") { skip++; return; }
    applyApproval(rr, name, at, "", "", "승인 (일괄)"); done++;
  });
  ui.sel = new Set(); ui.openId = null; save(); render();
  toast(skip ? `${done}건 승인했습니다. ${skip}건은 이미 처리되어 건너뛰었습니다.` : `${name} 이름으로 ${done}건 승인했습니다. (DSA 처리 확인)`);
}
function modeOptions(r) {
  if (r.videoOnly) return ["영상"];
  const st = courseStatus(r.to);
  if (r.modeChange === "영상") return ["영상"];
  if (r.modeChange === "자습") return ["자습"];
  if (r.modeChange === "현장") return st === "live" ? ["라이브"] : ["현장", "라이브"];
  const opts = st === "live" ? ["라이브"] : ["현장", "라이브"];
  if (videoOk(r.to) || r.wantVideo) opts.push("영상");
  return opts;
}
const defaultMode = (r) => (r.modeChange === "자습" ? "자습" : r.modeChange === "영상" || r.wantVideo ? "영상" : courseStatus(r.to) === "live" ? "라이브" : "현장");
function modeInline(r) {
  const st = courseStatus(r.to), def = defaultMode(r), opts = modeOptions(r);
  const closed = st === "closed" && !r.wantVideo && r.status !== "waitlist";
  return `${closed ? `<span class="mini no" title="자리가 없으면 '보류'로 대기자에 넣으세요">마감 수업</span>` : ""}<label class="mode-inline">수강 방식${opts.length > 1 ? `<select data-mode="${r.id}">${opts.map((m) => `<option ${m === def ? "selected" : ""}>${m}</option>`).join("")}</select>` : `<b>${opts[0]}</b><select data-mode="${r.id}" hidden><option selected>${opts[0]}</option></select>`}</label>`;
}
function modePick(r) {
  const st = courseStatus(r.to), def = defaultMode(r);
  const warn = st === "closed" && !r.wantVideo ? `<div class="warn" style="margin:12px 0 0"><i data-lucide="triangle-alert"></i><div><b>마감된 수업입니다.</b>자리가 없으면 "보류"로 대기자 목록에 넣어주세요.</div></div>` : "";
  return `${warn}<label class="field" style="margin:12px 0 0"><span>수강 방식 배정${r.modeChange ? ` (방식 변경 신청: ${modeText(r)})` : r.wantVideo ? " (학생 희망: 영상)" : st === "live" ? " (현장 마감)" : ""}</span><select data-mode="${r.id}">${modeOptions(r).map((m) => `<option ${m === def ? "selected" : ""}>${m}</option>`).join("")}</select></label>`;
}
const pickedMode = (r) => $app.querySelector(`select[data-mode="${r.id}"]`)?.value || defaultMode(r);
function applyApproval(rr, name, at, comment, memo, action) {
  rr.assignedMode = pickedMode(rr);
  const st = data.students[rr.student];
  st.video = (st.video || []).filter((x) => x !== rr.from && x !== rr.to);
  if (rr.assignedMode === "자습") st.courses = st.courses.filter((id) => id !== rr.from); // 자습 전환: 수업에서 빠짐
  else {
    if (rr.assignedMode === "영상") st.video.push(rr.to); // 영상(퀀텀)만 영상 수업으로 셈 (라이브는 해당 시간에 수강)
    st.courses = st.courses.map((id) => (id === rr.from ? rr.to : id));
  }
  rr.adminDecision = { at, name, result: "approved", comment, memo };
  rr.status = "approved";
  rr.history.push({ at, role: "행정실", name, action: `${action} (DSA 처리 확인, ${rr.assignedMode})`, comment, memo });
}
function waitBox(r) {
  return `<div class="actions"><p class="small muted" style="margin:0 0 8px">보류: ${esc(r.heldBy || "")} ${fmt(r.heldAt)}. 자리가 나면 승인하세요.</p>
    ${modePick({ ...r, to: r.to })}
    <label class="field" style="margin:12px 0 0"><span><i data-lucide="send" class="lbl-ic"></i>학생에게 보낼 의견 <span class="muted" style="font-weight:400">반려할 때는 필수</span></span><textarea data-comment="${r.id}" maxlength="300" rows="2"></textarea></label>
    <label class="field" style="margin:8px 0 0"><span><i data-lucide="lock" class="lbl-ic"></i>내부 메모</span><textarea data-memo="${r.id}" maxlength="300" rows="2" class="memo-input"></textarea></label>
    <div class="row"><button class="btn btn-danger" data-act="decide" data-result="rejected" data-id="${r.id}" data-status="${r.status}"><i data-lucide="x"></i>반려</button>
      <button class="btn btn-primary" data-act="decide" data-result="approved" data-id="${r.id}" data-status="${r.status}"><i data-lucide="check"></i>대기 승인 (DSA 처리 후)</button></div></div>`;
}
function retargetList(r, q) {
  const b = bundleOf(r.from) || data.settings.bundles.find((x) => x.id === r.bundleId);
  const me = data.students[r.student];
  const pool = (b ? b.courses : Object.keys(data.courses)).filter((id) => id !== r.from && id !== r.to && !me.courses.includes(id) && !takesSubject(r.student, id, r.from) && !isPartial(id));
  const words = q.trim().split(/\s+/).filter(Boolean);
  const list = pool.filter((id) => { const hay = `${label(id)} ${slotText(id)}`; return words.every((w) => hay.includes(w)); }).sort((x, y) => slotKey(x) - slotKey(y));
  if (!list.length) return `<p class="small muted" style="margin:8px 0 0">검색 결과가 없습니다.</p>`;
  return list.map((id) => { const n = findConflicts(r.student, r.from, id).length;
    return `<button type="button" class="rt-item" data-act="retarget" data-id="${r.id}" data-to="${id}" data-status="${r.status}"><span>${esc(data.courses[id].subject)} ${esc(data.courses[id].section)}</span><span class="muted small">${esc(slotText(id))}</span>${n ? `<span class="mini no">겹침 ${n}</span>` : ""}</button>`; }).join("");
}
function actionBox(r, kind) { // v13: 승인 우선 — 평소엔 버튼만, 의견·메모와 기타 기능은 필요할 때 펼침
  const phrases = myPhrases();
  const canRt = F(kind === "admin" ? "adminRetarget" : "hrRetarget");
  const canHold = kind === "admin" && r.to && F("hold") && r.status === "pending_admin";
  const rtOpen = ui.rtOpen === r.id, rejOpen = ui.rejectId === r.id, noteOpen = ui.noteOpen === r.id, moreOpen = ui.moreOpen === r.id || rtOpen;
  const prior = staffPrior(r);
  const note = `<div class="act-panel">
    <label class="field" style="margin:0 0 6px"><span>학생에게 보낼 의견 <span class="muted" style="font-weight:400">반려할 때는 필수</span></span>
      <textarea data-comment="${r.id}" maxlength="300" rows="2"></textarea></label>
    <div class="phrases-row">
      ${phrases.map((p, i) => `<button type="button" class="phrase" data-act="phrase" data-i="${i}" data-id="${r.id}">${esc(p)}</button>`).join("")}
      <button type="button" class="phrase edit" data-act="phraseEdit">${ui.phraseEdit ? "편집 닫기" : phrases.length ? "문구 편집" : "자주 쓰는 문구 만들기"}</button>
    </div>
    ${ui.phraseEdit ? `<div class="phrase-edit">
      <p class="small muted" style="margin:0 0 6px">여기서 고치면 모든 학생의 의견란에 똑같이 나옵니다. (내 화면에만 적용)</p>
      ${phrases.length ? `<ul class="phrase-admin">${phrases.map((p, i) => `<li><span>${esc(p)}</span><button class="icon-x" data-act="delMine" data-i="${i}" aria-label="삭제"><i data-lucide="x"></i></button></li>`).join("")}</ul>` : ""}
      <form class="add-row" data-form="mine"><input type="text" maxlength="100" placeholder="새 문구"><button class="btn btn-ghost" type="submit"><i data-lucide="plus"></i>추가</button></form>
      ${data.myPhrases[phraseOwner()] ? `<button class="link-btn" data-act="resetMine">기본 문구로 되돌리기</button>` : ""}</div>` : ""}
    <label class="field" style="margin:12px 0 0"><span>내부 메모 <span class="muted" style="font-weight:400">학생에게 안 보임</span></span>
      <textarea data-memo="${r.id}" maxlength="300" rows="2" class="memo-input" placeholder="담임과 행정실끼리만 공유할 내용"></textarea></label></div>`;
  const more = `<div class="act-panel">
    ${canRt || canHold ? `<div class="more-btns">${canRt && !rtOpen ? `<button class="btn btn-ghost" data-act="rtToggle" data-id="${r.id}"><i data-lucide="replace"></i>희망 수업 바꾸기</button>` : ""}${canHold ? `<button class="btn btn-ghost" data-act="hold" data-id="${r.id}" data-status="${r.status}"><i data-lucide="pause"></i>보류 (대기자로)</button>` : ""}</div>` : ""}
    ${rtOpen ? `<div class="rt-panel"><div class="rt-panel-h"><b>희망 수업 바꾸기</b><span class="small muted">같은 과목 수업, 시간 제한 없음</span><button class="icon-x" data-act="rtToggle" data-id="${r.id}" aria-label="닫기"><i data-lucide="x"></i></button></div>
      <input type="text" class="rt-search" data-rt="${r.id}" placeholder="과목, 선생님, 요일로 찾기 (예: 류지수, 월)">
      <div class="rt-list" id="rt-${r.id}">${retargetList(r, "")}</div></div>` : ""}
    ${prior}${logHTML(r)}</div>`;
  return `<div class="actions v13">
    <div class="act-bar">
      <div class="act-toggles">
        <button type="button" class="act-t" data-act="noteToggle" data-id="${r.id}" aria-expanded="${noteOpen}">의견·메모 쓰기<i data-lucide="${noteOpen ? "chevron-up" : "chevron-down"}"></i></button>
        <button type="button" class="act-t" data-act="moreToggle" data-id="${r.id}" aria-expanded="${moreOpen}">더보기${prior ? '<span class="dot-n" title="이전 신청 있음"></span>' : ""}<i data-lucide="${moreOpen ? "chevron-up" : "chevron-down"}"></i></button>
      </div>
      ${rejOpen ? `<span class="rej-hint"><i data-lucide="arrow-down"></i>아래에 의견을 적고 반려를 확정하세요</span>` : `<div class="act-btns">${kind === "admin" && r.to ? modeInline(r) : ""}<button class="btn btn-danger" data-act="rejectStart" data-id="${r.id}"><i data-lucide="x"></i>반려</button>
        <button class="btn btn-primary" data-act="decide" data-result="approved" data-id="${r.id}" data-status="${r.status}"><i data-lucide="check"></i>승인</button></div>`}
    </div>
    <div ${noteOpen || rejOpen ? "" : "hidden"}>${note}</div>
    ${rejOpen ? `<div class="rej-confirm"><p><b>반려하시겠어요?</b> 위 '학생에게 보낼 의견'은 학생 화면에 그대로 보입니다.</p>
      <div class="rej-btns"><button class="btn btn-ghost" data-act="rejectCancel" data-id="${r.id}">취소</button>
      <button class="btn btn-danger" data-act="decide" data-result="rejected" data-id="${r.id}" data-status="${r.status}"><i data-lucide="x"></i>이 의견으로 반려하기</button></div></div>` : ""}
    ${moreOpen ? more : ""}
  </div>`;
}
const staffPrior = (r) => (F("priorHistory") ? priorHTML(r) : "");
/* 담임 결정을 한 줄로 요약 (처리할 차례인 상세 화면용) */
function decisionLine(r) {
  const out = [];
  const one = (who, d) => d && out.push(`<div class="dec-line ${d.result === "approved" ? "ok" : "no"}"><i data-lucide="${d.result === "approved" ? "check" : "x"}"></i><span><b>${who} ${esc(d.name)}</b> ${d.result === "approved" ? "승인" : "반려"}${d.comment ? ` · “${esc(d.comment)}”` : ""} <span class="muted small">${fmtDay(d.at)}</span>${d.memo ? `<span class="dec-memo"><i data-lucide="lock"></i>${esc(d.memo)}</span>` : ""}</span></div>`);
  one(HR[r.homeroom] ? HR_TYPE[HR[r.homeroom].type] : "담임", r.homeroomDecision);
  return out.join("");
}
function statusBadges(r) {
  if (r.modeChange === "영상") return "";
  const now = courseStatus(r.to), then = r.toStatus || "open";
  if (r.status === "approved" || r.status.startsWith("rejected") || r.status === "cancelled") return then !== "open" ? `<span class="small muted">신청 당시</span>${statusTag(then)}` : "";
  if (now === then) return statusTag(now);
  return `<span class="small muted">신청 당시</span>${statusTag(then) || '<span class="mini ok">접수 중</span>'}<span class="small muted">지금</span>${statusTag(now) || '<span class="mini ok">접수 중</span>'}`;
}
function cardHTML(r, mode, compact = false) {
  const s = data.students[r.student]; const meta = statusMeta(r);
  const staff = mode !== "student";
  const head = !staff ? `<div class="req-who">${fmt(r.createdAt)} 신청</div>`
    : `<div class="req-who">${esc(s.name)} 학생<span class="sub">학생키 ${r.student}, ${esc(s.ban || "")}반, ${fmt(r.createdAt)} 신청</span></div>`;
  const route = staff ? `<span class="route"><i data-lucide="${r.skipped ? "arrow-down-right" : "user-check"}"></i>${esc(r.subject)}: ${r.noHomeroom ? `수학담임 미지정 (${esc(s.ban || "")}반), 행정실로 바로 넘어옴` : r.skipped ? `담임 승인 생략, ${esc(hrLabel(r.homeroom))} 참고` : esc(hrLabel(r.homeroom))}</span>` : "";

  let actions = "";
  const cancelable = F("studentCancel") && (r.status === "pending_homeroom" || (r.status === "pending_admin" && r.skipped) || r.status === "waitlist");
  if (mode === "student" && cancelable && !(env.readOnly && env.readOnly())) actions = `<div class="actions"><div class="row"><button class="btn btn-ghost" data-act="cancel" data-id="${r.id}" data-status="${r.status}">신청 취소</button></div></div>`;
  if (mode === "homeroom" && r.status === "pending_homeroom" && r.homeroom === ui.role) actions = actionBox(r, "homeroom");
  if (mode === "admin" && r.status === "waitlist") actions = actionBox(r, "admin");
  if (mode === "admin" && r.status === "pending_admin") actions = actionBox(r, "admin");

  let result = "";
  if (!staff && r.status === "approved") result = `<div class="result ok"><i data-lucide="circle-check"></i>변경이 승인되어 디멤버에 반영되었습니다. 이 화면의 수업 목록은 반영이 늦을 수 있으니, 정확한 시간표는 디멤버에서 확인해 주세요.</div>`;
  if (!staff && r.status.startsWith("rejected")) result = `<div class="result no"><i data-lucide="circle-alert"></i>반려되었습니다. 아래 의견을 확인하세요.</div>`;

  if (compact) return `<div class="req detail-in">
    ${r.to ? `<div class="detail-status">${statusBadges(r)}${r.periodName ? `<span class="mini mute">${esc(r.periodName)} · ${KIND_LABEL[r.kind] || ""}</span>` : ""}${r.proxyBy ? `<span class="mini mute">${esc(r.proxyBy.role)} ${esc(r.proxyBy.name)} 직접 등록 (학생 신청 아님)</span>` : ""}${r.status === "waitlist" && staff ? `<span class="mini wl">보류: ${esc(r.heldBy || "")} ${fmt(r.heldAt)}</span>` : ""}${r.modeChange ? `<span class="mini ok">같은 수업, ${r.modeChange === "자습" ? "자습 전환" : `수강 방식 ${modeText(r)}`}</span>` : r.wantVideo ? '<span class="mini ok">학생 희망: 영상(퀀텀)</span>' : ""}</div>` : ""}${r.assignedMode ? `<p class="small" style="margin:0 0 8px;color:var(--teal-text)">수강 방식: <b>${esc(r.assignedMode)}</b></p>` : ""}
    <div class="d-top ${r.conflicts?.length && staff ? "two" : ""}"><p class="reason"><span class="muted small">신청 사유</span><br>${esc(r.reason)}</p>
    ${warnHTML(r.conflicts, staff)}</div>
    ${staff && actions ? "" : trackHTML(r)}${result}
    ${staff && actions ? decisionLine(r) : (r.homeroomDecision || r.adminDecision) ? `<div class="decisions">${decisionHTML(HR[r.homeroom] ? HR_TYPE[HR[r.homeroom].type] : "담임", r.homeroomDecision, false, staff)}${decisionHTML("행정실", r.adminDecision, true, staff)}</div>` : ""}
    ${staff && !actions ? (F("priorHistory") ? priorHTML(r) : "") + logHTML(r) : ""}
    ${actions}</div>`;
  return `<article class="req ${ui.flash === r.id ? "flash" : ""}">
    <div class="req-head">${head}<span class="pill ${meta.tone}">${meta.label}</span></div>
    ${route}
    <div class="change"><span class="from">${esc(label(r.from))}</span><i data-lucide="arrow-right"></i><span>${esc(toLabel(r))}</span>${r.to ? statusBadges(r) : ""}</div>${r.assignedMode ? `<p class="small" style="margin:-4px 0 8px;color:var(--teal-text)">수강 방식: <b>${esc(r.assignedMode)}</b></p>` : ""}
    <p class="reason">${esc(r.reason)}</p>
    ${warnHTML(r.conflicts, staff)}
    ${trackHTML(r)}${result}
    ${(r.homeroomDecision || r.adminDecision) ? `<div class="decisions">${decisionHTML(HR[r.homeroom] ? HR_TYPE[HR[r.homeroom].type] : "담임", r.homeroomDecision, false, staff)}${decisionHTML("행정실", r.adminDecision, true, staff)}</div>` : ""}
    ${staff ? (F("priorHistory") ? priorHTML(r) : "") + logHTML(r) : ""}
    ${actions}</article>`;
}

/* ───── 학생 ───── */
const MY_FILTERS = [["all", "전체"], ["active", "확인 중"], ["waitlist", "대기"], ["approved", "디멤버 반영 완료"], ["rejected", "반려"], ["cancelled", "취소"]];
function myMatch(r, f) {
  if (f === "all") return true;
  if (f === "active") return ["pending_homeroom", "pending_admin"].includes(r.status);
  if (f === "rejected") return r.status.startsWith("rejected");
  return r.status === f;
}
function mySearchMatch(r, q) {
  if (!q) return true;
  const hay = [r.from, r.to].filter((id) => data.courses[id]).flatMap((id) => { const c = data.courses[id]; return [c.subject, c.section, c.teacher, label(id)]; }).join(" ") + " " + (r.toText || "");
  return hay.includes(q);
}
function busySet(sid = ME_STUDENT) {
  return new Set(data.requests.filter((r) => r.student === sid && ACTIVE.includes(r.status)).map((r) => r.from));
}
/* v8: 학생 화면 — 주간 시간표에서 바꿀 수업을 눌러 신청 */
const PERIOD_TIME = { 0: "07:50", 1: "08:00", 2: "09:00", 3: "10:00", 4: "11:00", 5: "13:10", 6: "14:10", 7: "15:10", 8: "16:10", 9: "17:10", 10: "19:10", 11: "20:10", 12: "21:10" };
// 윈터스쿨(반 이름에 '-', 예: 1-1W): 1교시 08:30 → 점심 → 2교시 13:30, 3교시부터는 그리지 않음
const WINTER_TIME = { 1: "08:30", 2: "13:30" };
const isWinterBan = (ban) => String(ban || "").includes("-");
function timetableHTML(sid) {
  const me = data.students[sid];
  const busy = busySet(sid);
  const changed = new Set(data.requests.filter((r) => r.student === sid && r.status === "approved" && r.to !== r.from).map((r) => r.to));
  const pendingDm = new Set(data.requests.filter((r) => r.student === sid && r.status === "approved" && r._sheetPending).map((r) => r.from)); // 데이터에 아직 남아 있는 바꾸기 전 수업 칸
  const ids = groupedCourses(me.courses).flatMap((g) => g.ids);
  const winter = isWinterBan(me.ban);
  const cell = {}; let minP = 1, maxP = winter ? 2 : 12; const usedDays = new Set();
  ids.forEach((id) => (data.courses[id].slots || []).forEach(([d, p]) => { (cell[d] ||= {}); if (!cell[d][p]) cell[d][p] = id; usedDays.add(d); minP = Math.min(minP, p); if (!winter) maxP = Math.max(maxP, p); }));
  const days = [...DAY_ORDER].filter((d) => "월화수목금".includes(d) || usedDays.has(d));
  const covered = {};
  const openRules = rulesFor(sid, ui.role !== "student", false);
  let rows = "";
  for (let p = minP; p <= maxP; p++) {
    if (winter) { if (p === 2 && minP < 2) rows += `<tr class="tt-break"><th>점심</th><td colspan="${days.length}"></td></tr>`; }
    else {
      if (p === 5 && minP < 5) rows += `<tr class="tt-break"><th>점심</th><td colspan="${days.length}"></td></tr>`;
      if (p === 10 && minP < 10) rows += `<tr class="tt-break"><th>저녁</th><td colspan="${days.length}"></td></tr>`;
    }
    rows += `<tr><th scope="row"><b>${p}</b><span>${(winter ? WINTER_TIME[p] : PERIOD_TIME[p]) || ""}</span></th>`;
    days.forEach((d) => {
      if (covered[d + p]) return;
      const id = cell[d]?.[p];
      if (!id) { rows += `<td class="tt-empty"></td>`; return; }
      let span = 1; while (cell[d]?.[p + span] === id && p + span <= maxP && !(p + span === 5 && p < 5) && !(p + span === 10 && p < 10)) { covered[d + (p + span)] = 1; span++; }
      const c = data.courses[id], vid = isVideo(sid, id);
      const canApply = openRules.length && openRules.some((r) => fromCheck(sid, r, id)?.ok);
      const tag = busy.has(id) ? `<em class="t-wait">신청 중</em>` : pendingDm.has(id) ? `<em class="t-wait t-dm" title="승인됐지만 시간표 데이터에는 아직 들어오지 않았어요. 디멤버에서 실제 시간표를 확인해 주세요.">디멤버에서 확인</em>` : changed.has(id) ? `<em class="t-ok">변경됨</em>` : vid ? `<em class="t-vid">영상</em>` : "";
      rows += `<td rowspan="${span}"><button type="button" class="pick tt-c ${vid ? "vid" : ""} ${openRules.length && !canApply ? "dim" : ""}" data-act="pickFrom" data-id="${id}" ${busy.has(id) ? 'data-busy="1"' : ""} aria-label="${esc(c.subject)} ${esc(c.section)} ${esc(slotText(id))}"><b>${esc(c.subject)}</b><span>${esc(c.section)}</span>${tag}</button></td>`;
    });
    rows += `</tr>`;
  }
  return `<div class="tt-wrap"><table class="tt"><thead><tr><th></th>${days.map((d) => `<th scope="col">${d}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
function periodBanner(sid) {
  const open = rulesFor(sid, false, false);
  if (!open.length) return `<div class="st-banner off"><i data-lucide="calendar-x"></i><span>${esc(data.settings.closedMsg || "지금은 신청 기간이 아닙니다.")}</span></div>`;
  const ps = [...new Set(open.map((r) => r.period))];
  const anyOk = data.students[sid].courses.some((c) => open.some((r) => fromCheck(sid, r, c)?.ok));
  if (!anyOk) return `<div class="st-banner off"><i data-lucide="info"></i><span><b>신청 기간</b> ${ps.map((p) => esc(p.name)).join(" / ")} · 지금 신청할 수 있는 수업이 없습니다. 이미 신청했거나 대상이 아닌 경우예요.</span></div>`;
  return `<div class="st-banner on"><i data-lucide="calendar-check"></i><span><b>신청 기간</b> ${ps.map((p) => `${esc(p.name)} · ${md(p.start)} ~ ${md(p.end)}`).join(" / ")}</span></div>`;
}
function renderStudent() {
  const me = data.students[ME_STUDENT];
  $app.innerHTML = `<div class="page st8">
    <section class="intro"><h1>과목 변경 신청</h1></section>
    ${periodBanner(ME_STUDENT)}
    <div class="st-grid">
      <section class="card tt-card"><h2><span class="stepn">1</span>변경 희망하는 수업을 시간표에서 누르세요</h2>
        ${timetableHTML(ME_STUDENT)}
        <p class="tt-foot"><i data-lucide="user-round"></i>${rulesFor(ME_STUDENT, false, false).length ? '<span class="small" style="margin-right:8px">흐린 칸은 지금 신청할 수 없는 수업이에요 ·</span>' : ""}${esc(me.ban)}반 · ${mathOf(ME_STUDENT) ? esc(hrLabel(mathOf(ME_STUDENT))) + " · " : ""}${esc(hrLabel(me.lnc))}</p>
      </section>
      <section class="card" id="formCard"></section>
    </div>
    <h2 class="section-title"><i data-lucide="inbox"></i>내 신청 현황</h2>
    <div class="chips" id="myChips"></div>
    <label class="field" id="mySearchBox"><span>과목, 수업, 선생님 이름으로 찾기</span><input type="text" id="mySearch" value="${esc(ui.mySearch)}" placeholder="예: 수학, B반, 최수학"></label>
    <div id="mineList"></div>
  </div>`;
  repaintForm();
  paintMine();
}
const formSid = () => (ui.role === "student" ? ME_STUDENT : ui.proxySid);
function formHTML(sid, proxy) {
  const all = rulesFor(sid, proxy, false);
  const title = proxy ? `<h2><i data-lucide="repeat-2"></i>직접 등록: ${esc(sid)} ${esc(data.students[sid].name)}</h2>` : `<h2><span class="stepn">2</span>신청서</h2>`;
  if (!all.length && !proxy) return title + `<div class="pick-hint"><i data-lucide="calendar-x"></i><span>신청 기간이 열리면 여기서 신청할 수 있습니다. 시간표는 지금 듣는 수업 확인용으로 볼 수 있어요.</span></div>`;
  if (!all.length) return title + `<div class="notice"><i data-lucide="calendar-x"></i><span>${proxy ? "지금 열린 신청 기간이 없거나, 이 학생이 신청할 수 있는 종류가 없습니다." : esc(data.settings.closedMsg || "")}</span></div>`;
  const st = data.students[sid];
  const from = st.courses.includes(ui.formFrom) && !isHidden(ui.formFrom) ? ui.formFrom : "";
  // 1단계: 바꿀 수업 (전체 수강 수업)
  let fromSel = `<label class="field"><span>1. 바꿀 수업</span><select id="from"><option value="">수업을 고르세요 (왼쪽 목록에서 눌러도 됩니다)</option>
    ${groupedCourses(st.courses).map((g) => `<optgroup label="${esc(g.name)}">${g.ids.map((id) => { const c = data.courses[id]; return `<option value="${id}" ${id === from ? "selected" : ""}>${esc(c.subject)} ${esc(c.section)} (${esc(slotText(id))})</option>`; }).join("")}</optgroup>`).join("")}</select></label>`;
  { // v8: 학생·직접 등록 모두 시간표에서 고름 → 고른 수업을 요약으로 보여주고 select는 숨김
    const hid = `<select id="from" hidden aria-hidden="true"><option value="${from}" selected></option></select>`;
    if (!from) return (proxy ? title : `<h2><span class="stepn">2</span>신청서</h2>`) + `<div class="pick-hint"><i data-lucide="mouse-pointer-click"></i><span>시간표에서 <b>바꾸고 싶은 수업</b>을 눌러 주세요.</span></div>`;
    const c = data.courses[from];
    fromSel = `<div class="from-sum"><div><span class="small muted">바꿀 수업</span><b>${esc(c.subject)} ${esc(c.section)}</b><span class="small muted">${esc(slotText(from))}${isVideo(sid, from) ? " · 영상 수강" : ""}</span></div><button type="button" class="btn-link" data-act="pickFrom" data-id="">다시 고르기</button></div>${hid}`;
  }
  if (!from) return title + fromSel + `<p class="small muted" style="margin:-8px 0 0">수업을 고르면 그 수업으로 할 수 있는 신청 종류가 나옵니다.</p>`;
  // 2단계: 이 수업에 맞는 신청 종류
  let fit = all.map((r) => ({ r, chk: fromCheck(sid, r, from) })).filter((x) => x.chk);
  if (!proxy) { // 학생에게는 같은 종류 버튼을 하나만 (신청 가능한 쪽 우선)
    fit.sort((a, b) => (b.chk.ok ? 1 : 0) - (a.chk.ok ? 1 : 0));
    fit = fit.filter((x, i) => fit.findIndex((y) => y.r.kind === x.r.kind) === i);
    const order = ["video", "study", "teacher", "vswap"]; fit.sort((a, b) => order.indexOf(a.r.kind) - order.indexOf(b.r.kind));
  }
  const fitOk = fit.filter((x) => x.chk.ok);
  if (!fitOk.length) {
    const why = fit.length ? fit[0].chk.why : blockText(sid, from, null);
    return title + fromSel + `<div class="notice"><i data-lucide="info"></i><span><b>${esc(label(from))}</b><br>${esc(why)}</span></div>`;
  }
  if (!fitOk.some((x) => x.r.id === ui.ruleId)) ui.ruleId = fitOk[0].r.id;
  const rule = fitOk.find((x) => x.r.id === ui.ruleId).r;
  const sum = ruleSummary(rule, !proxy);
  return title + fromSel + `
    <div class="field"><span class="step-l">${proxy ? "2. " : ""}신청 종류</span>
      <div class="kind-pick" role="radiogroup" aria-label="신청 종류">${fit.map(({ r, chk }) => `<button type="button" class="kind-b" data-act="pickRule" data-rule="${r.id}" aria-pressed="${r.id === rule.id}" ${chk.ok ? "" : "disabled"}><b>${KIND_LABEL[r.kind]}</b>${proxy ? `<span>${esc(r.period.name)}${r.proxyOnly ? " (직접 등록 전용)" : ""}</span>` : ""}${chk.ok ? "" : `<span>${esc(chk.why)}</span>`}</button>`).join("")}</div></div>
    ${sum.length ? `<ul class="rule-sum">${sum.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
    <form id="reqForm">
      ${rule.kind === "vswap" ? `<label class="field"><span>${proxy ? "3. " : ""}새로 들을 영상 수업 <span class="muted" style="font-weight:400">영상(퀀텀)으로만 수강</span></span><select id="to"><option value="">선택하세요</option></select></label>` : ""}
      ${rule.kind === "teacher" ? `<label class="field"><span>${proxy ? "3. " : ""}희망 수업 <span class="muted" style="font-weight:400">${rule.sameTime ? "같은 과목, 같은 시간대 수업만" : "같은 과목의 수업만"}</span></span><select id="to"><option value="">선택하세요</option></select></label>
      <div id="otherBox" hidden><label class="field"><span>희망 수업 직접 입력</span><input type="text" id="toText" maxlength="60" placeholder="예: 영어 OOO선생님 월요일 1~2교시 수업"></label></div>
      <div id="modeBox" hidden><span class="small" style="font-weight:700;color:var(--ink-2)">수강 방식</span><div class="mode-pick" id="modePick"></div></div>` : ""}
      <div id="blockMsg"></div>
      <div id="statusMsg"></div>
      <div id="liveWarn"></div>
      <p id="routeInfo" class="small muted" style="margin:-4px 0 16px"></p>
      <label class="field"><span>${proxy ? "신청 사유 (학생 요청 내용)" : "신청 사유"}</span><textarea id="reason" maxlength="500" rows="4" placeholder="${proxy ? "학생 요청 내용이나 상담 결과를 적어주세요." : "선생님이 판단하실 수 있도록 구체적으로 적어주세요."}"></textarea>
        <span class="hint"><span></span><span id="cnt">0 / 500</span></span></label>
      ${!proxy && F("notice") ? noticeBox() : ""}
      <button class="btn btn-primary btn-wide" type="submit"><i data-lucide="send"></i>${proxy ? "등록하기" : "신청하기"}</button>
    </form>`;
}
/* 학생 신청 유의사항 (설정 › 문구·화면에서 수정) */
const DEFAULT_NOTICE = "신청 즉시 반영되지 않습니다. 선생님 승인 후에도 처리에 시간이 더 걸릴 수 있습니다.\n수업 최소 1일 전까지 신청해 주세요.\n월요일 수업은 금요일 오전까지 신청해 주세요.\n선생님 승인 여부 등에 따라 확인이 더 늦어질 수 있습니다.";
function noticeBox() {
  const lines = String(data.settings.noticeMsg ?? DEFAULT_NOTICE).split("\n").map((t) => t.trim()).filter(Boolean);
  return lines.length ? `<div class="notes"><b><i data-lucide="alert-circle" class="lbl-ic"></i>신청 전 꼭 확인하세요</b><ul>${lines.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>` : "";
}
function repaintForm() {
  const box = document.getElementById("formCard"); if (!box) return;
  const sid = formSid(); if (!sid) return;
  const reason = document.getElementById("reason")?.value || "";
  box.innerHTML = formHTML(sid, ui.role !== "student");
  const r = document.getElementById("reason"); if (r && reason) { r.value = reason; updateCount(); }
  document.querySelectorAll(".pick").forEach((b) => b.classList.toggle("selected", b.dataset.id === ui.formFrom));
  if (document.getElementById("reqForm")) onFromChange(); else icons();
}

function paintMine() {
  const mine = data.requests.filter((r) => r.student === ME_STUDENT);
  const few = mine.length <= 3; // v8: 신청이 적으면 필터·검색을 숨김
  document.getElementById("myChips").hidden = few; const sb = document.getElementById("mySearchBox"); if (sb) sb.hidden = few;
  if (few) ui.myFilter = "all";
  document.getElementById("myChips").innerHTML = MY_FILTERS.map(([k, l]) => `<button class="chip" data-act="myFilter" data-f="${k}" aria-pressed="${ui.myFilter === k}">${l} <span class="muted">${mine.filter((r) => myMatch(r, k)).length}</span></button>`).join("");
  const q = ui.mySearch.trim();
  const list = sorted(mine.filter((r) => myMatch(r, ui.myFilter) && mySearchMatch(r, q)));
  document.getElementById("mineList").innerHTML = !mine.length ? `<div class="empty">아직 신청한 내역이 없습니다.</div>`
    : list.length ? tableHTML(list, "student", { defDir: -1 }) : `<div class="empty">조건에 맞는 신청이 없습니다.</div>`;
  icons();
}
/* 바꿀 수업을 고르면 규칙에 맞는 희망 수업을 보여줌 */
const curRule = () => findRule(ui.ruleId);
/* 신청 못 하는 수업을 눌렀을 때: 설정해둔 안내 문구를 신청서 안에 보여줌 */
function blockText(sid, id, rule) {
  const b = bundleOf(id);
  if (!b) return blockDefault(); // 묶음 없는 수업
  const open = rulesFor(sid, ui.role !== "student").filter((r) => r.bundles.includes(b.id));
  if (!open.length) return b.blockMsg || blockDefault(); // 지금 열린 신청이 없는 묶음
  if (rule && !rule.bundles.includes(b.id)) return `이 수업은 '${open.map((r) => KIND_LABEL[r.kind]).filter((v, i, a) => a.indexOf(v) === i).join("', '")}'로 신청할 수 있습니다. 위에서 신청 종류를 바꿔주세요.`;
  if (rule && rule.prereq) return `${data.settings.periods.find((p) => p.id === rule.prereq)?.name || "지정한 기간"}에 영상으로 바꾼 수업만 수업 변경을 신청할 수 있습니다.`;
  return b.blockMsg || blockDefault();
}
function showBlock(id, why) {
  const box = document.getElementById("blockMsg"); if (!box) return;
  const msg = why || blockText(formSid(), id, curRule());
  box.innerHTML = `<div class="notice"><i data-lucide="info"></i><span><b>${esc(label(id))}</b><br>${esc(msg)}</span></div>`;
  document.getElementById("from").value = "";
  document.querySelectorAll(".pick").forEach((b) => b.classList.toggle("selected", b.dataset.id === id));
  icons(); box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
function onFromChange() {
  const sid = formSid(), rule = curRule();
  const from = document.getElementById("from")?.value || "";
  const to = document.getElementById("to");
  if (rule && rule.kind === "vswap" && to) {
    const prev = to.value, me = data.students[sid];
    const opts = (from ? vswapTargets(sid, rule, from) : []).sort((x, y) => (bundleOf(x)?.name || "").localeCompare(bundleOf(y)?.name || "", "ko") || slotKey(x) - slotKey(y));
    to.disabled = !from;
    to.innerHTML = !from ? `<option value="">바꿀 수업을 먼저 고르세요</option>` : opts.length ? `<option value="">선택하세요</option>${opts.map((id) => `<option value="${id}">${esc(label(id))}</option>`).join("")}` : `<option value="">고를 수 있는 영상 수업이 없습니다</option>`;
    if (to.querySelector(`option[value="${CSS.escape(prev)}"]`)) to.value = prev;
  }
  if (rule && rule.kind === "teacher" && to) {
    const prev = to.value;
    if (!from) { to.innerHTML = `<option value="">바꿀 수업을 먼저 고르세요</option>`; to.disabled = true; }
    else {
      const me = data.students[sid], b = bundleOf(from);
      const opts = b ? b.courses.filter((id) => !me.courses.includes(id) && !takesSubject(sid, id, from) && !isHidden(id) && (!F("hidePartial") || !isPartial(id)) && !isVideoOnly(id) && (F("waitApply") || courseStatus(id) !== "closed") && (!rule.sameTime || sameSlots(id, from))).sort((x, y) => slotKey(x) - slotKey(y)).map((id) => data.courses[id]) : [];
      to.disabled = false;
      to.innerHTML = (opts.length ? `<option value="">선택하세요</option>${opts.map((c) => `<option value="${c.id}">${esc(c.subject)} ${esc(c.section)} (${esc(slotText(c.id))})${COURSE_STATUS[courseStatus(c.id)].tag ? ` [${COURSE_STATUS[courseStatus(c.id)].tag}]` : ""}${videoOk(c.id) ? " [영상 가능]" : ""}</option>`).join("")}`
        : `<option value="">${rule.sameTime ? "같은 시간대에 바꿀 수 있는 수업이 없습니다" : "같은 과목에 바꿀 수 있는 다른 수업이 없습니다"}</option>`) + (F("otherInput") ? `<option value="__other">기타 (직접 입력)</option>` : "");
      if (to.querySelector(`option[value="${CSS.escape(prev)}"]`)) to.value = prev;
    }
  }
  updateLive();
}
function updateLive() {
  const sid = formSid(), rule = curRule();
  const from = document.getElementById("from")?.value;
  const w = document.getElementById("liveWarn"), info = document.getElementById("routeInfo"), sm = document.getElementById("statusMsg");
  if (!w || !rule) return;
  w.innerHTML = ""; sm.innerHTML = ""; info.textContent = "";
  if (rule.kind === "vswap") {
    if (from) sm.innerHTML = `<div class="notice"><i data-lucide="monitor-play"></i><span>지금 영상 수업 하나를 빼고, 고른 수업을 <b>영상(퀀텀)으로만</b> 듣도록 바꿉니다. 영상 수업 개수는 그대로입니다.</span></div>`;
  } else if (rule.kind === "video") {
    if (from) sm.innerHTML = `<div class="notice"><i data-lucide="monitor-play"></i><span>같은 수업을 <b>영상(퀀텀)</b>으로 듣도록 신청합니다. 수업과 시간은 그대로입니다.</span></div>`;
  } else if (rule.kind === "study") {
    if (from) sm.innerHTML = `<div class="notice"><i data-lucide="book-marked"></i><span>이 수업 대신 <b>자습</b>하도록 신청합니다. 승인되면 수업 목록에서 빠집니다.</span></div>`;
  } else {
    const to = document.getElementById("to")?.value;
    document.getElementById("otherBox").hidden = to !== "__other";
    const mb = document.getElementById("modeBox");
    const csReal = to && to !== "__other" ? courseStatus(to) : "open";
    const canVideo = F("videoWish") && to && to !== "__other" && videoOk(to);
    if (canVideo) {
      const prev = document.querySelector('input[name="wantMode"]:checked')?.value || "room";
      const roomLabel = csReal === "live" ? "라이브" : csReal === "closed" ? "강의실 (대기 신청)" : "강의실 수업";
      document.getElementById("modePick").innerHTML = `<label><input type="radio" name="wantMode" value="room" ${prev !== "video" ? "checked" : ""}>${roomLabel}</label><label><input type="radio" name="wantMode" value="video" ${prev === "video" ? "checked" : ""}>영상 (퀀텀)</label>`;
    }
    mb.hidden = !canVideo;
    const wantVideo = canVideo && document.querySelector('input[name="wantMode"]:checked')?.value === "video";
    const cs = wantVideo ? "open" : csReal;
    sm.innerHTML = wantVideo ? `<div class="notice"><i data-lucide="monitor-play"></i><span><b>영상(퀀텀)</b>으로 신청됩니다. 영상 수강은 시간 겹침 확인에서 빠집니다.</span></div>`
      : cs === "live" ? `<div class="notice"><i data-lucide="radio"></i><span>현장 수업은 마감되어 <b>라이브</b>로 신청됩니다.</span></div>`
      : cs === "closed" ? `<div class="notice"><i data-lucide="hourglass"></i><span>현재 마감된 수업이라 <b>대기 신청</b>으로 접수됩니다. 자리가 나면 순서대로 반영됩니다.</span></div>` : "";
    w.innerHTML = F("conflictWarn") && from && to && to !== "__other" && !wantVideo ? warnHTML(findConflicts(sid, from, to), false) : "";
  }
  if (from) {
    const b = bundleOf(from);
    const to = document.getElementById("to")?.value;
    const need = needHomeroom(rule, from, to && !to.startsWith("__") ? to : "");
    const hr = b ? homeroomFor(sid, b.route) : "";
    info.textContent = need ? (hr ? `${hrLabel(hr)} 선생님이 먼저 확인합니다.` : "담임 정보가 없어 행정실에서 바로 확인합니다.") : "담임 승인 없이 행정실에서 바로 확인합니다.";
  }
  icons();
}
/* ───── 표 목록 (행을 누르면 아래로 펼침) ───── */
function flagsHTML(r) {
  const out = [];
  if (r.conflicts?.length) out.push(`<span class="mini no" title="희망 수업 시간이 이 수업과 겹침: ${esc(r.conflicts.join(" / "))}">시간 겹침</span>`);
  const st = r.to ? (["approved", "cancelled"].includes(r.status) || r.status.startsWith("rejected") ? r.toStatus : courseStatus(r.to)) : "";
  if (st === "closed" && !r.wantVideo) out.push(`<span class="mini no" title="희망 수업이 마감되어 대기로 처리됩니다">마감 수업</span>`);
  if (st === "live") out.push(`<span class="mini wait" title="현장 마감으로 라이브 수강">라이브</span>`);
  if (!r.to) out.push(`<span class="mini wait">직접입력</span>`);
  if (r.proxyBy && r.proxyBy.role !== "행정실" && r.homeroom !== ui.role && false) out.push("");
  if (r.proxyBy) out.push(`<span class="mini mute">${r.proxyBy.role === "행정실" ? "행정실 등록" : "선생님 등록"}</span>`);
  if (r.modeChange === "자습") out.push(`<span class="mini wait">자습 전환</span>`);
  else if (r.modeChange) out.push(`<span class="mini ok">방식 변경</span>`);
  else if (r.videoOnly) out.push(`<span class="mini ok">영상만</span>`);
  else if (r.wantVideo) out.push(`<span class="mini ok">영상 희망</span>`);
  const prior = data.requests.filter((x) => x.id !== r.id && x.student === r.student && x.createdAt < r.createdAt && (x.bundleId ? x.bundleId === r.bundleId : x.subject === r.subject)).length;
  if (prior && ui.role !== "student") out.push(`<span class="mini mute">재신청 ${prior}</span>`);
  if (r.noHomeroom) out.push(`<span class="mini wait">담임 미지정</span>`);
  if (r._sheetPending && ui.role !== "student") out.push(`<span class="mini wait" title="승인한 변경이 아직 학생시간표 시트(디멤버)에 들어오지 않았습니다. DSA 처리 여부를 확인하세요.">시간표 시트 반영 전</span>`);
  return out.join(" ");
}
const STATUS_ORDER = { pending_homeroom: 1, pending_admin: 2, waitlist: 3, approved: 4, rejected_homeroom: 5, rejected_admin: 6, cancelled: 7 };
const SORTS = { date: (r) => r.createdAt, student: (r) => r.student, bundle: (r) => r.subject || "", status: (r) => STATUS_ORDER[r.status] || 9,
  change: (r) => label(r.from) + " " + toLabel(r), hr: (r) => r.homeroomDecision?.name || (r.skipped ? "~" : ""), flag: (r) => flagsHTML(r).split("mini").length };
function sortList(list, defDir) {
  const k = ui.sort?.key || "date", dir = ui.sort?.key ? ui.sort.dir : defDir;
  return [...list].sort((a, b) => { const x = SORTS[k](a), y = SORTS[k](b); return (x < y ? -1 : x > y ? 1 : 0) * dir || a.createdAt.localeCompare(b.createdAt) * dir; });
}
function th(key, text, defDir, cls = "") {
  const active = (ui.sort?.key || "date") === key;
  const dir = ui.sort?.key ? ui.sort.dir : defDir;
  return `<th class="${cls}"><button class="th-sort ${active ? "on" : ""}" data-act="sort" data-key="${key}" data-def="${defDir}">${text}${active ? (dir > 0 ? " ▲" : " ▼") : ""}</button></th>`;
}
function tableHTML(list, mode, { defDir = -1, selectable = false, keepOrder = false, hideStatus = false } = {}) {
  if (!list.length) return "";
  const staff = mode !== "student";
  const rows = keepOrder && !ui.sort ? list : sortList(list, defDir);
  const cols = staff ? (mode === "admin" ? 9 : 8) + (selectable ? 1 : 0) - (hideStatus ? 1 : 0) : 4;
  const head = staff
    ? `<tr>${selectable ? `<th class="c-sel"><input type="checkbox" data-act="selAll" aria-label="전체 선택" ${rows.every((r) => ui.sel.has(r.id)) ? "checked" : ""}></th>` : ""}${th("date", "신청일", defDir)}${th("student", "학생", defDir)}${th("bundle", "과목", defDir, "c-m")}${th("change", "바꿀 수업 → 희망 수업", defDir)}${mode === "admin" ? th("hr", "담임 승인", defDir, "c-m") : ""}${th("flag", "주의", defDir, "c-m")}${hideStatus ? "" : th("status", "상태", defDir)}<th class="c-x"></th></tr>`
    : `<tr>${th("date", "신청일", defDir)}${th("change", "바꿀 수업 → 희망 수업", defDir)}${th("status", "상태", defDir)}<th class="c-x"></th></tr>`;
  const body = rows.map((r) => {
    const s = data.students[r.student], meta = statusMeta(r), open = ui.openId === r.id;
    const change = r.modeChange ? `<b>${esc(label(r.from))}</b> <span class="mini ${r.modeChange === "자습" ? "wait" : "ok"}">${r.modeChange === "자습" ? "자습 전환" : `수강 방식 ${modeText(r)}`}</span>`
      : `<span class="t-from">${esc(label(r.from))}</span> <i data-lucide="arrow-right" class="t-arrow"></i> <b>${esc(toLabel(r))}</b>`;
    const tr = staff
      ? `<tr class="t-row ${open ? "open" : ""} ${ui.flash === r.id ? "flash" : ""}" data-act="toggleRow" data-id="${r.id}">
          ${selectable ? `<td class="c-sel"><input type="checkbox" data-act="selRow" data-id="${r.id}" aria-label="${esc(s.name)} 선택" ${ui.sel.has(r.id) ? "checked" : ""}></td>` : ""}
          <td class="c-date">${fmtDay(r.createdAt)}</td><td class="c-stu"><b>${esc(s.name)}</b> <span class="muted small">${esc(r.student)} ${esc(s.ban || "")}</span></td>
          <td class="c-m">${esc(r.subject || "")}</td><td class="c-chg">${change}</td>
          ${mode === "admin" ? `<td class="c-m small">${r.homeroomDecision ? esc(r.homeroomDecision.name) : r.skipped ? '<span class="muted">생략</span>' : "-"}</td>` : ""}
          <td class="c-m c-flag">${flagsHTML(r)}</td>${hideStatus ? "" : `<td><span class="pill ${meta.tone}">${meta.label}</span></td>`}<td class="c-x"><i data-lucide="${open ? "chevron-up" : "chevron-down"}"></i></td></tr>`
      : `<tr class="t-row ${open ? "open" : ""} ${ui.flash === r.id ? "flash" : ""}" data-act="toggleRow" data-id="${r.id}">
          <td class="c-date">${fmtDay(r.createdAt)}</td><td class="c-chg">${change}</td><td><span class="pill ${meta.tone}">${meta.label}</span></td><td class="c-x"><i data-lucide="${open ? "chevron-up" : "chevron-down"}"></i></td></tr>`;
    return tr + (open ? `<tr class="t-detail"><td colspan="${cols}">${cardHTML(r, mode, true)}</td></tr>` : "");
  }).join("");
  return `<div class="tbl-wrap"><table class="tbl ${staff ? "staff" : "mine"}"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

/* ───── 담임, 교무 공통 목록 ───── */
function listScope() { return isHR() ? data.requests.filter((r) => r.homeroom === ui.role && (F("skippedToHr") || !r.skipped)) : data.requests; }
function listBodyHTML(scope, role) {
  const q = ui.search.trim();
  const list = scope.filter((r) => matchFilter(r, ui.filter) && (!q || data.students[r.student].name.includes(q) || r.student.includes(q)));
  return list.length ? tableHTML(list, role === "admin" ? "admin" : "homeroom", { defDir: -1 }) : `<div class="empty">조건에 맞는 신청이 없습니다.</div>`;
}
function listTabHTML(scope, role) {
  const filters = FILTERS;
  return `<div class="chips">${filters.map(([k, l]) => `<button class="chip" data-act="filter" data-f="${k}" aria-pressed="${ui.filter === k}">${l} <span class="muted">${scope.filter((r) => matchFilter(r, k)).length}</span></button>`).join("")}</div>
    <label class="field"><span>학생 이름이나 학생키로 찾기</span><input type="text" id="search" value="${esc(ui.search)}" placeholder="예: 홍길동, 5027"></label>
    <p class="small muted" style="margin:-8px 0 12px">기본은 최신 신청부터입니다. 열 제목을 누르면 정렬되고, 줄을 누르면 자세한 내용이 펼쳐집니다.</p>
    <div id="listArea">${listBodyHTML(scope, role)}</div>`;
}
function pendingTabHTML(pending, mode, emptyText) {
  const bulk = mode === "homeroom" ? F("hrBulk") : F("adminBulk"); // 담임·행정실 모두 일괄 승인
  ui.sel = new Set([...ui.sel].filter((id) => pending.some((r) => r.id === id)));
  return `${bulk && pending.length ? `<div class="bulk-bar"><span>${ui.sel.size ? `<b>${ui.sel.size}건</b> 선택됨` : "여러 건을 체크해 한 번에 승인"}</span><button class="btn btn-primary" data-act="bulkApprove" ${ui.sel.size ? "" : "disabled"}><i data-lucide="check-check"></i>선택한 신청 승인</button></div>` : ""}
    ${pending.length ? tableHTML(pending, mode, { defDir: 1, selectable: bulk, hideStatus: true }) : `<div class="empty">${emptyText}</div>`}`;
}

/* ───── 담임 ───── */
function renderHomeroom() {
  setTimeout(() => { if (ui.tab === "proxy" && ui.proxySid) repaintForm(); });
  const scope = data.requests.filter((r) => r.homeroom === ui.role && (F("skippedToHr") || !r.skipped));
  const pending = oldestFirst(scope.filter((r) => r.status === "pending_homeroom"));
  const tabs = [["pending", "승인 대기", pending.length], ["all", "전체 현황"], ["proxy", "직접 등록"]];
  if (!tabs.some(([k]) => k === ui.tab)) ui.tab = "pending";
  const body = ui.tab === "pending" ? pendingTabHTML(pending, "homeroom", "확인할 신청이 없습니다. 학생 화면에서 신청하면 여기에 나타납니다.") : ui.tab === "proxy" ? proxyTabHTML() : listTabHTML(scope, "homeroom");
  $app.innerHTML = `<div class="page">
    <section class="intro"><h1>과목 변경 승인</h1><p>승인하면 행정실로 넘어갑니다.</p></section>
    ${tabsHTML(tabs)}${body}</div>`;
}

/* ───── 교무(행정실) ───── */
/* 직접 등록(선생님이 학생 대신): 담임은 담당 학생, 행정실은 전체 학생 */
function proxyStudents() {
  const ids = Object.keys(data.students).sort();
  return isHR() ? ids.filter((sid) => data.students[sid].lnc === ui.role || mathOf(sid) === ui.role) : ids;
}
function proxyOptions(q) {
  const words = q.trim().split(/\s+/).filter(Boolean);
  const list = proxyStudents().filter((sid) => words.every((w) => `${sid} ${data.students[sid].name} ${data.students[sid].ban}`.includes(w))).slice(0, 200);
  return `<option value="">학생을 고르세요 (${list.length}명)</option>` + list.map((sid) => `<option value="${sid}" ${sid === ui.proxySid ? "selected" : ""}>${sid} ${esc(data.students[sid].name)} (${esc(data.students[sid].ban)})</option>`).join("");
}
function proxyTabHTML() { // v14: 학생 고르기 → 그 학생 시간표에서 수업 누르기 → 등록
  if (ui.proxySid && !proxyStudents().includes(ui.proxySid)) ui.proxySid = "";
  const sid = ui.proxySid;
  const note = isHR() ? "본인 담당 과목은 담임 승인을 거친 것으로 처리됩니다." : "행정실 직접 등록은 신청과 최종 승인을 함께 처리합니다.";
  if (!sid) return `<section class="card proxy-find"><h2><span class="stepn">1</span>학생 고르기</h2>
      <p class="small muted" style="margin:-4px 0 12px">학생 대신 신청을 등록합니다. ${note}</p>
      <label class="field"><span>이름, 학번, 반으로 찾기</span><input type="text" id="proxyQ" placeholder="예: 홍길동, 5465, A2"></label>
      <select id="proxyPick" size="8" class="proxy-pick" aria-label="학생 목록">${proxyOptions("")}</select></section>`;
  const st = data.students[sid];
  return `<div class="proxy-who"><button type="button" class="btn btn-ghost proxy-back" data-act="proxyClear" aria-label="학생 목록으로 돌아가기"><i data-lucide="arrow-left"></i>학생 목록</button><span class="stepn">1</span><b>${esc(st.name)}</b><span class="muted">${esc(sid)} · ${esc(st.ban)}반</span><span class="small muted proxy-note">${note}</span></div>
    <div class="st-grid">
      <section class="card tt-card"><h2><span class="stepn">2</span>바꿀 수업을 시간표에서 누르세요</h2>${timetableHTML(sid)}</section>
      <section class="card" id="formCard"></section>
    </div>`;
}
function waitTabHTML(waits) {
  if (!waits.length) return `<div class="empty">대기 중인 신청이 없습니다. 승인 대기에서 '보류'를 누르면 여기로 옵니다.</div>`;
  return `<p class="small muted" style="margin:0 0 12px">희망 수업별로 보류한 순서대로 정렬됩니다. 자리가 나면 앞 순번부터 승인하세요.</p>
    ${tableHTML([...waits].sort((a, b) => label(a.to).localeCompare(label(b.to), "ko") || a.heldAt.localeCompare(b.heldAt)), "admin", { defDir: 1, keepOrder: true })}`;
}
function renderAdmin() {
  setTimeout(() => { if (ui.tab === "proxy" && ui.proxySid) repaintForm(); });
  if (ui.tab === "settings") { // v9: 설정은 별도 화면
    $app.innerHTML = `<div class="page">
      <button class="back-link" data-act="tab" data-tab="pending"><i data-lucide="chevron-left"></i>처리 화면으로</button>
      <section class="intro"><h1>설정</h1><p>학기 중 몇 번만 바꾸는 항목입니다.</p></section>
      ${settingsHTML()}</div>`;
    return;
  }
  const pending = oldestFirst(data.requests.filter((r) => r.status === "pending_admin"));
  const waits = data.requests.filter((r) => r.status === "waitlist");
  const tabs = [["pending", "승인 대기", pending.length], ...(F("hold") || waits.length ? [["wait", "대기자", waits.length]] : []), ["all", "전체 현황"], ["proxy", "직접 등록"]];
  if (!tabs.some(([k]) => k === ui.tab)) ui.tab = "pending";
  const body = ui.tab === "pending" ? pendingTabHTML(pending, "admin", "확인할 신청이 없습니다.") : ui.tab === "wait" ? waitTabHTML(waits) : ui.tab === "proxy" ? proxyTabHTML() : listTabHTML(data.requests, "admin");
  $app.innerHTML = `<div class="page">
    <section class="intro adm-head"><h1>과목 변경 처리</h1><button class="btn btn-ghost" data-act="tab" data-tab="settings"><i data-lucide="settings"></i>설정</button></section>
    <div class="adm-tabs">${tabsHTML(tabs)}
      ${env.staffName ? `<span class="staff-pick" id="staffPick">처리 담당자 <b>${esc(env.staffName)}</b></span>` : `<label class="staff-pick ${data.currentStaff ? "" : "missing"}" id="staffPick">처리 담당자<select id="staff"><option value="">선택하세요</option>${data.settings.staff.map((n) => `<option ${n === data.currentStaff ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>`}</div>
    ${body}</div>`;
}

/* ───── 설정: 학생 안내 문구 (학생 화면 어디에 나오는지 번호로 연결) ───── */
function textsHTML() {
  const f = (n, title, where, input) => `<div class="tx-row"><div class="tx-h"><span class="tx-n">${n}</span><b>${title}</b><span class="small muted">${where}</span></div>${input}</div>`;
  return `<section class="card"><h2><i data-lucide="message-circle"></i>학생 화면 안내 문구${helpIcon("texts")}</h2>
    <div class="tx-wrap">
      <div class="tx-map" aria-hidden="true"><div class="tx-map-t">학생 화면</div>
        <div class="m-title">과목 변경 신청</div><div class="m-box m1"><span class="tx-n">1</span>맨 위 안내</div>
        <div class="m-cols"><div class="m-col"><div class="m-lbl">지금 듣고 있는 수업</div><div class="m-line"></div><div class="m-line"></div><div class="m-line"></div></div>
          <div class="m-col"><div class="m-lbl">변경 신청하기</div><div class="m-box m2"><span class="tx-n">2</span>신청 기간이 아닐 때</div><div class="m-box m4"><span class="tx-n">4</span>신청 안 받는 수업을 눌렀을 때</div><div class="m-line"></div><div class="m-box m3"><span class="tx-n">3</span>유의사항</div><div class="m-btn">신청하기</div></div></div></div>
      <div class="tx-fields">
        ${f(1, "맨 위 안내", "제목 바로 아래 · 줄바꿈 가능 · 비우면 안 보임", `<textarea data-set-intro="1" rows="3" maxlength="600">${esc(data.settings.introMsg ?? "")}</textarea>`)}
        ${f(2, "신청 기간이 아닐 때", "열린 기간이 없을 때 신청서 자리에", `<input type="text" data-set-closed="1" value="${esc(data.settings.closedMsg || "")}" maxlength="120">`)}
        ${f(3, "신청 유의사항", "신청하기 버튼 바로 위 노란 상자 · 한 줄에 한 항목", `<textarea data-set-notice="1" rows="4" maxlength="800">${esc(data.settings.noticeMsg ?? DEFAULT_NOTICE)}</textarea>`)}
        ${f(4, "신청 안 받는 수업을 눌렀을 때", "묶음 없는 수업, 또는 묶음별 문구가 비었을 때 기본으로", `<input type="text" data-set-msg="1" value="${esc(blockDefault())}" maxlength="100">`)}
      </div></div>
  </section>`;
}

/* ───── 설정: 기능 설정 (전체 스위치 + 지금 적용 중인 규칙 요약) ───── */
const GATE_UI = { open: ["열기", "학생이 들어와서 신청·취소할 수 있습니다."], view: ["보기만", "학생은 내 신청 현황만 봅니다. 신청·취소는 막힙니다."], closed: ["닫기", "학생에게 안내 문구만 보입니다. 이미 들어와 있던 학생도 바로 막힙니다."] };
const GATE_DEF_MSG = { view: "지금은 과목 변경 신청·취소를 잠시 멈췄습니다. 내 신청 현황은 볼 수 있어요.", closed: "지금은 과목 변경 신청 페이지를 점검하고 있습니다. 잠시 후 다시 들어와 주세요." };
function gateBoxHTML() {
  const now = ["open", "view", "closed"].includes(data.settings.studentGate) ? data.settings.studentGate : "open";
  const pick = ui.gatePick || now;
  return `<div class="gatebox g-${now}">
    <div class="gatebox-h"><i data-lucide="door-open"></i><b>학생 페이지</b><span class="gate-now">지금: ${GATE_UI[now][0]}</span></div>
    <div class="gate-seg" role="radiogroup" aria-label="학생 페이지">${Object.keys(GATE_UI).map((g) => `<button type="button" role="radio" aria-checked="${g === pick}" class="gate-btn g-${g} ${g === pick ? "on" : ""}" data-act="gatePick" data-gate="${g}">${GATE_UI[g][0]}</button>`).join("")}</div>
    <p class="small muted" style="margin:8px 0">${esc(GATE_UI[pick][1])}</p>
    <label class="small" style="display:block;font-weight:700;margin-bottom:4px">학생에게 보일 안내 문구 <span class="muted" style="font-weight:400">(보기만·닫기일 때, 비우면 기본 문구)</span></label>
    <textarea id="gateMsg" rows="2" ${pick === "open" ? "disabled" : ""} placeholder="${esc(GATE_DEF_MSG[pick] || GATE_DEF_MSG.closed)}">${esc(data.settings.gateMsg || "")}</textarea>
    <div style="display:flex;justify-content:flex-end;margin-top:8px"><button type="button" class="btn btn-primary" data-act="gateSave" ${pick === now && !ui.gatePick ? "" : ""}><i data-lucide="save"></i>저장</button></div>
  </div>`;
}
function featuresHTML() {
  const sw = (it) => { const on = F(it.key); return `<label class="fsw ${on ? "on" : ""}">
    <span class="fsw-txt"><b>${esc(it.label)}</b><small>${esc(on ? it.on : it.off)}</small></span>
    <span class="switch-ui"><input type="checkbox" role="switch" data-feat="${it.key}" ${on ? "checked" : ""} aria-label="${esc(it.label)}"><span class="knob"></span></span>
    <span class="fsw-state">${on ? "켜짐" : "꺼짐"}</span></label>`; };
  const offCount = FEATURES.flatMap((g) => g.items).filter((it) => !FIXED_ON.has(it.key) && !F(it.key)).length;
  const fixedList = FEATURES.flatMap((g) => g.items).filter((it) => FIXED_ON.has(it.key)).map((it) => it.label);
  const P = data.settings.periods || [];
  const openP = P.filter((p) => periodState(p).on);
  return `<section class="card"><h2><i data-lucide="toggle-right"></i>기능 설정${helpIcon("features")}</h2>
    ${gateBoxHTML()}
    ${offCount ? `<p class="small" style="margin:0 0 12px"><span class="pill wait">꺼진 기능 ${offCount}개</span></p>` : ""}
    <div class="fgroups">${FEATURES.map((g) => ({ ...g, items: g.items.filter((it) => !FIXED_ON.has(it.key)) })).filter((g) => g.items.length).map((g) => `<div class="fgroup"><div class="fgroup-h"><i data-lucide="${g.icon}"></i>${esc(g.group)}</div>${g.items.map(sw).join("")}</div>`).join("")}</div>
    <details class="fixed-d"><summary>항상 켜져 있는 기능 ${fixedList.length}개</summary><p class="small muted">${fixedList.map(esc).join(" · ")}</p></details>
    <div class="row" style="display:flex;justify-content:flex-end;margin-top:12px"><button class="btn btn-ghost" data-act="featReset"><i data-lucide="rotate-ccw"></i>모두 기본값(켜짐)으로</button></div>
  </section>`;
}

/* 신청 개수 제한 편집: 그룹(묶음 모음)마다 최대 과목 수 + 전체 최대 */
function limitsBox(p, r) {
  const L = r.limits; const ds = `data-pid="${p.id}" data-rid="${r.id}"`;
  const bundles = data.settings.bundles.filter((b) => r.bundles.includes(b.id));
  const used = new Set((L.groups || []).flatMap((g) => g.bundles));
  const free = bundles.filter((b) => !used.has(b.id));
  return `<div class="limits">
    ${(L.groups || []).map((g) => `<div class="lim-g">
      <input type="text" class="lim-name" data-lset="name" data-gid="${g.id}" ${ds} value="${esc(g.name)}" maxlength="20" aria-label="그룹 이름">
      ${ui.limEdit === g.id ? `<span class="lim-bs">${bundles.map((b) => `<label class="${g.bundles.includes(b.id) ? "on" : ""}"><input type="checkbox" data-lset="bundle" data-b="${b.id}" data-gid="${g.id}" ${ds} ${g.bundles.includes(b.id) ? "checked" : ""}>${esc(b.name)}</label>`).join("")}<button class="btn-link" data-act="limEdit" data-gid="">완료</button></span>`
        : `<span class="lim-sel">${g.bundles.map((bid) => `<span class="cchip">${esc(data.settings.bundles.find((b) => b.id === bid)?.name || "")}</span>`).join("") || '<span class="small muted">과목 없음</span>'}<button class="btn-link" data-act="limEdit" data-gid="${g.id}">과목 고르기</button></span>`}
      <label class="lim-max">최대<input type="number" min="1" max="9" data-lset="max" data-gid="${g.id}" ${ds} value="${g.max || 1}">과목</label>
      <button class="icon-x" data-act="delGroup" data-gid="${g.id}" ${ds} aria-label="그룹 삭제"><i data-lucide="x"></i></button></div>`).join("")}
    <div class="lim-foot"><button class="btn-link" data-act="addGroup" ${ds}>+ 그룹 추가</button>
      <label class="lim-max">전체 최대<input type="number" min="0" max="20" data-lset="total" ${ds} value="${L.total || 0}">과목 <span class="muted small">(0 = 제한 없음)</span></label></div>
    ${free.length ? `<p class="small" style="margin:0;color:var(--warn)">그룹에 넣지 않은 묶음: ${free.map((b) => esc(b.name)).join(", ")} (그룹 제한 없이 전체 최대만 적용)</p>` : ""}
  </div>`;
}

/* ───── 설정: 대상 학생 명단 (성적 조건 등) ───── */
function listsHTML() {
  const L = data.settings.lists || [];
  const used = (id) => (data.settings.periods || []).flatMap((p) => p.rules.filter((r) => r.listId === id).map((r) => `${p.name} › ${KIND_LABEL[r.kind]}`));
  return `<section class="card">${pageHead("list-checks", "대상 명단", "list", "특정 학생만 신청할 수 있게 할 때 쓰는 학생 목록입니다. 명단을 누르면 학생을 넣고 뺄 수 있습니다.")}
    ${L.map((l) => { const u = used(l.id); const open = ui.listOpen === l.id; return `<div class="slist ${open ? "open" : ""}">
      <div class="slist-head"><input type="text" class="bundle-name" data-list="name" data-lid="${l.id}" value="${esc(l.name)}" maxlength="30" aria-label="명단 이름">
        <label class="list-sw" title="끄면 이 명단을 쓰는 규칙이 전체 학생에게 열립니다"><span class="switch-ui"><input type="checkbox" role="switch" data-list-on="${l.id}" ${l.enabled !== false ? "checked" : ""} aria-label="명단 사용"><span class="knob"></span></span><b>${l.enabled !== false ? "사용" : "꺼짐"}</b></label><span class="small">${l.ids.length}명</span><span class="small muted">갱신 ${fmt(l.updatedAt)}</span>
        <button class="btn btn-ghost" data-act="toggleList" data-lid="${l.id}">${open ? "접기" : "학생 넣고 빼기"}</button>
        <button class="icon-x" data-act="delList" data-lid="${l.id}" aria-label="명단 삭제"><i data-lucide="trash-2"></i></button></div>
      <p class="small muted" style="margin:4px 0 0">${l.enabled === false ? `꺼져 있어서 ${u.length ? `${u.map(esc).join(", ")} 규칙이 전체 학생에게 열려 있습니다` : "효과가 없습니다"}.` : u.length ? `적용되는 곳: ${u.map(esc).join(", ")}` : "아직 어떤 규칙에도 연결되지 않았습니다. 신청 기간 › 규칙 › 추가 조건 › '대상 학생'에서 고르면 적용됩니다."}${l.note ? ` · ${esc(l.note)}` : ""}</p>
      ${open ? `<div class="slist-body">
        <div class="chips ltabs">${[["file", "파일 올리기"], ["paste", "학번 붙여넣기"], ["one", "한 명씩 추가"]].map(([k, t]) => `<button class="chip" data-act="listTab" data-k="${k}" aria-pressed="${(ui.listTab || "file") === k}">${t}</button>`).join("")}</div>
        ${(ui.listTab || "file") === "file" ? `<p class="small muted" style="margin:0 0 8px">엑셀(.xlsx)이나 CSV 파일을 고르세요. 첫 행에 '학번' 열이 있으면 그 열을 읽고, 없으면 첫 번째 열에서 학번을 찾습니다.</p>
          <input type="file" accept=".xlsx,.xls,.csv,.txt" data-list="file" data-lid="${l.id}">` : ""}
        ${(ui.listTab || "file") === "paste" ? `<p class="small muted" style="margin:0 0 8px">학번을 쉼표나 줄바꿈으로 구분해 붙여넣으세요.</p><textarea rows="3" id="paste-${l.id}" placeholder="5003, 5012 또는 한 줄에 하나씩"></textarea>
          <div style="margin-top:8px"><button class="btn btn-primary" data-act="pasteList" data-lid="${l.id}"><i data-lucide="clipboard-paste"></i>붙여넣은 학번 반영</button></div>` : ""}
        ${(ui.listTab || "file") === "one" ? `<div class="add-row"><input type="text" id="lq-${l.id}" placeholder="이름이나 학번" list="dl-students"><button class="btn btn-ghost" data-act="addOne" data-lid="${l.id}"><i data-lucide="user-plus"></i>추가</button></div>` : ""}
        ${(ui.listTab || "file") !== "one" ? `<div class="lmode"><span class="small muted">반영 방법</span><label class="toggle small"><input type="radio" name="mode-${l.id}" value="add" checked>기존 명단에 더하기</label><label class="toggle small"><input type="radio" name="mode-${l.id}" value="replace">명단을 새로 바꾸기</label></div>` : ""}
        <div class="small" style="font-weight:700;margin:12px 0 4px">지금 명단 ${l.ids.length}명</div>
        <div class="slist-ids">${l.ids.slice().sort().map((sid) => `<span class="cchip">${esc(sid)} ${esc(data.students[sid]?.name || "(명부에 없음)")}<button class="cx" data-act="delOne" data-lid="${l.id}" data-sid="${sid}" aria-label="빼기"><i data-lucide="x"></i></button></span>`).join("") || '<span class="small muted">비어 있음</span>'}</div>
      </div>` : ""}
    </div>`; }).join("")}
    <datalist id="dl-students">${Object.entries(data.students).map(([sid, st]) => `<option value="${sid} ${esc(st.name)}">`).join("")}</datalist>
    <form class="add-row" data-form="list" style="margin-top:16px"><input type="text" maxlength="30" placeholder="새 명단 이름 (예: 2027 9월 성적 조건)"><button class="btn btn-primary" type="submit"><i data-lucide="plus"></i>명단 만들기</button></form>
    <p class="small muted" style="margin:12px 0 0">나중에 성적 데이터가 시트로 정리되면, 그 시트에서 기준(예: 등급)으로 자동으로 명단을 만드는 방식도 붙일 수 있습니다.</p>
  </section>`;
}
function applyIds(l, ids, mode) {
  const known = ids.filter((x) => data.students[x]), unknown = ids.filter((x) => !data.students[x]);
  const before = l.ids.length;
  l.ids = mode === "replace" ? [...new Set(known)] : [...new Set([...l.ids, ...known])];
  l.updatedAt = nowISO(); l.note = "";
  save(); render();
  toast(`${l.name}: ${mode === "replace" ? `${l.ids.length}명으로 바꿨습니다` : `${l.ids.length - before}명 추가 (총 ${l.ids.length}명)`}${unknown.length ? `. 명부에 없는 학번 ${unknown.length}개는 제외: ${unknown.slice(0, 5).join(", ")}${unknown.length > 5 ? " 외" : ""}` : ""}`);
}
const pickIds = (text) => [...new Set((String(text).match(/\d{4,6}/g) || []))];
async function readListFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    const rows = (await file.text()).split(/\r?\n/).map((r) => r.split(/[,\t]/));
    return idsFromRows(rows);
  }
  if (!window.XLSX) throw new Error("엑셀을 읽는 도구를 불러오지 못했습니다. CSV로 저장해서 올려주세요.");
  const wb = window.XLSX.read(await file.arrayBuffer(), { type: "array" });
  const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false });
  return idsFromRows(rows);
}
function idsFromRows(rows) {
  const hi = rows.findIndex((r) => (r || []).some((c) => String(c).trim() === "학번"));
  const col = hi >= 0 ? rows[hi].findIndex((c) => String(c).trim() === "학번") : 0;
  return [...new Set(rows.slice(hi + 1).map((r) => String((r || [])[col] ?? "").trim()).filter((v) => /^\d{4,6}$/.test(v)))];
}

/* ───── 설정: 신청 기간과 규칙 ───── */
const md = (d) => { const [, m, dd] = (d || "").split("-"); return m ? `${+m}월 ${+dd}일` : ""; };
/* 규칙을 사람이 읽는 문장으로 */
function ruleSentence(p, r) {
  if (r.kind === "vswap") return `${r.listId ? `<b>'${esc(listOf(r.listId)?.name || "")}' 명단</b> 학생은` : "학생은"} 지금 영상으로 듣는 수업 하나를 <b>${esc(r.bundles.map((id) => data.settings.bundles.find((b) => b.id === id)?.name).filter(Boolean).join("·") || "고른 과목")}</b>의 ${r.vswapSame ? "같은 과목" : "다른"} 수업 영상으로 바꿀 수 있어요. <b>영상으로만</b> 수강하고 개수는 그대로예요. ${r.approval === "homeroom" ? "<b>담임 승인 → 행정실</b>에서 처리해요." : "담임 없이 <b>행정실</b>에서 바로 처리해요."}`;
  const names = r.bundles.map((id) => data.settings.bundles.find((b) => b.id === id)?.name).filter(Boolean);
  const subj = names.length ? `<b>${names.map(esc).join("·")}</b> 수업은` : `<span class="warn-t">과목을 아직 고르지 않았어요.</span>`;
  const how = r.approval === "homeroom" ? "<b>담임 승인 → 행정실</b>에서 처리해요." : "담임 없이 <b>행정실</b>에서 바로 처리해요.";
  const who = r.proxyOnly ? `<b>${KIND_LABEL[r.kind]}</b>을 선생님·행정실이 <b>직접 등록</b>할 수 있어요. (학생 화면엔 안 보여요)` : `학생이 <b>${KIND_LABEL[r.kind]}</b>을 신청할 수 있어요.`;
  return `${subj} ${who} ${how}`;
}
function ruleChips(p, r) {
  const c = [];
  if (r.sameTime) c.push("같은 시간대 수업만");
  if ((r.bans || []).length) c.push(`대상 반: ${banText(r.bans)}`);
  if (r.kind === "video" && r.videoMax) c.push(`영상 최대 ${r.videoMax}개`);
  if (r.kind === "vswap" && r.vswapSame) c.push("같은 과목 안에서만");
  if (r.limits?.on) c.push("개수 제한: " + [...(r.limits.groups || []).map((g) => `${g.name} ${g.max || 1}`), r.limits.total ? `전체 ${r.limits.total}` : ""].filter(Boolean).join(", "));
  if (r.listId) c.push(listOn(r.listId) ? `대상: ${listOf(r.listId)?.name}` : `대상 명단 꺼짐 (전체 학생)`);
  if (r.kind === "video") c.push(r.videoScope === "all" ? "영상: 고른 과목 전체" : "영상: 영상 허용한 수업만");
  if (r.prereq) c.push(`${PER().find((x) => x.id === r.prereq)?.name || ""}에 영상으로 바꾼 수업만`);
  if ((r.except || []).length) c.push(`예외: ${r.except.map(label).join(", ")}는 ${r.approval === "homeroom" ? "행정실 바로" : "담임 승인"}`);
  return c;
}
const periodRank = (p) => { const st = periodState(p); if (st.on) return 0; if (p.force === "closed" || todayStr() < p.start) return 1; return 2; }; // 열림 → 예정·닫힘 → 지난
const periodClass = (p) => { const st = periodState(p); if (st.on) return "on"; if (p.force !== "closed" && todayStr() > p.end) return "past"; return "future"; };
/* v17: 시트(선택예상인원)에서 수업 목록 붙여넣기 */
const AREA_GUESS = [[/화법|언어|독서|문학|작문|국어/, "국어"], [/대수|미적|확통|확률|기하|수학/, "수학"], [/영어/, "영어"], [/통사|통과|사회|과학|탐구|지리|윤리|물리|화학|생명|지구|한국사/, "탐구"]];
function parseCourseSheet(text) {
  const rows = String(text).replace(/\r/g, "").split("\n").map((l) => l.split("\t"));
  const norm = (x) => String(x || "").replace(/\s+/g, "");
  const hi = rows.findIndex((r) => r.some((c) => norm(c) === "과목") && r.some((c) => norm(c) === "그룹") && r.some((c) => norm(c) === "요일"));
  if (hi < 0) return { error: "머리글 줄(구분 · 요일 · 시간 · 과 목 · 그룹 · 조합 · 선생님)을 찾지 못했어요. 머리글 줄까지 함께 복사해 주세요." };
  const H = rows[hi].map(norm), col = (n) => H.indexOf(n);
  const c = { gu: col("구분"), day: col("요일"), time: col("시간"), subj: col("과목"), grp: col("그룹"), combo: col("조합"), t: col("선생님") };
  const out = { bundles: [], courses: [], skipped: [] }, byKey = {};
  let label = "", last = null;
  rows.slice(hi + 1).forEach((r, i) => {
    const g = (k) => (c[k] >= 0 ? String(r[c[k]] || "").trim() : "");
    const gu = g("gu").match(/^\[(.+)\]$/); if (gu) label = gu[1].trim();
    const day = g("day"), subj = g("subj"), grpRaw = g("grp"), teacher = g("t"), combo = g("combo");
    if (!r.join("").trim()) return;
    if (!subj && !grpRaw && day && last) { // 같은 수업의 다른 요일·시간 (예: 통합과학 완성 목 9~12교시)
      const t2 = g("time").match(/(\d+)\s*(?:~\s*(\d+))?\s*교시/);
      if (t2 && "월화수목금토일".includes(day) && day.length === 1) { for (let p = +t2[1]; p <= +(t2[2] || t2[1]); p++) last.slots.push([day, p]); return; }
    }
    if (!day || !subj || !grpRaw) { out.skipped.push(`${hi + i + 2}번째 줄: ${r.filter(Boolean).slice(0, 4).join(" ") || "(빈 줄)"}`); return; }
    if (!"월화수목금토일".includes(day) || day.length !== 1) { out.skipped.push(`${hi + i + 2}번째 줄: 요일 '${day}'`); return; }
    const tm = g("time").match(/(\d+)\s*(?:~\s*(\d+))?\s*교시/);
    if (!tm) { out.skipped.push(`${hi + i + 2}번째 줄: 시간 '${g("time")}'`); return; }
    if (+(tm[2] || tm[1]) < +tm[1]) { out.skipped.push(`${hi + i + 2}번째 줄: 시간이 거꾸로 '${g("time")}'`); return; }
    const a = +tm[1], b = +(tm[2] || tm[1]); const slots = []; for (let p = a; p <= b; p++) slots.push([day, p]);
    const key = grpRaw.replace(/[.\s]+$/, "");
    if (!byKey[key]) { const name = label || key; const area = (AREA_GUESS.find(([re]) => re.test(name + subj)) || [0, "기타"])[1]; byKey[key] = { key, name, area, route: area === "수학" ? "math" : "lnc", courses: [], study: false }; out.bundles.push(byKey[key]); }
    if (/자습/.test(subj) && !teacher) { byKey[key].study = true; last = null; return; }
    if (!teacher) { out.skipped.push(`${hi + i + 2}번째 줄: 선생님 없음 (${subj})`); return; }
    const cs = { subject: subj, section: teacher, combo, slots, key };
    out.courses.push(cs); byKey[key].courses.push(cs); last = cs;
  });
  out.bundles = out.bundles.filter((x) => x.courses.length);
  return out;
}
/* 시트 수업이 이미 있는 수업(과목·선생님·시간이 같음)이면 그 ID를 다시 씀 → 지금 학생 시간표와 연결 유지 */
const slotSig = (slots) => slots.map(([d, p]) => d + p).sort().join(",");
function sameCourseId(x) { const sig = slotSig(x.slots); return Object.values(data.courses).find((c) => c.subject === x.subject && c.section === x.section && slotSig(c.slots || []) === sig)?.id || ""; }
function importCardHTML() {
  const imp = ui.imp;
  return `<section class="card imp-card"><h2><i data-lucide="sheet"></i>시트에서 수업 목록 가져오기</h2>
    <p class="small muted" style="margin:0 0 8px">구글 시트 <b>선택예상인원</b> 탭에서 머리글 줄(구분·요일·시간·과 목·그룹·조합·선생님…)부터 마지막 수업 줄까지 복사해 붙여넣으세요. <b>그룹</b>이 같은 수업끼리 하나의 묶음이 됩니다.</p>
    <textarea id="impText" rows="${imp ? 3 : 5}" placeholder="여기에 붙여넣기 (Ctrl+V)">${esc(ui.impText || "")}</textarea>
    <div class="row" style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px">${imp ? `<button class="btn btn-ghost" data-act="impCancel">취소</button>` : ""}<button class="btn btn-ghost" data-act="impRead"><i data-lucide="scan-search"></i>읽어 보기</button></div>
    ${imp?.error ? `<div class="warn"><i data-lucide="triangle-alert"></i><div>${esc(imp.error)}</div></div>` : ""}
    ${imp && !imp.error ? `<div class="imp-prev">
      ${!imp.courses.length ? `<div class="warn"><i data-lucide="triangle-alert"></i><div>읽은 수업이 없습니다. 머리글 줄과 수업 줄을 함께 복사했는지 확인해 주세요.</div></div>` : ""}
      <p><b>묶음 ${imp.bundles.length}개 · 수업 ${imp.courses.length}개</b> <span class="small muted">(지금 학생 시간표와 같은 수업 ${imp.courses.filter((x) => sameCourseId(x)).length}개 · 새 수업 ${imp.courses.filter((x) => !sameCourseId(x)).length}개)</span>${imp.bundles.some((b) => b.study) ? ` · 자습 가능 묶음 ${imp.bundles.filter((b) => b.study).length}개` : ""}${imp.skipped.length ? ` · <span style="color:var(--warn)">건너뛴 줄 ${imp.skipped.length}개</span>` : ""}</p>
      <div class="wrap-x"><table class="set-table"><thead><tr><th>묶음</th><th>영역 · 담임</th><th>수업</th></tr></thead><tbody>
      ${imp.bundles.map((b) => `<tr><td><b>${esc(b.name)}</b><br><span class="small muted">${esc(b.key)}${b.study ? " · 자습 가능" : ""}</span></td><td class="small">${esc(b.area)} · ${b.route === "math" ? "수학담임" : "L&amp;C담임"}</td>
        <td class="small">${b.courses.map((x) => `${esc(x.combo)} ${esc(x.section)} <span class="muted">${esc(x.subject !== b.name ? x.subject + " · " : "")}${esc(compactSlots(x.slots, true))}</span>`).join("<br>")}</td></tr>`).join("")}
      </tbody></table></div>
      ${imp.skipped.length ? `<details class="paste-d"><summary>건너뛴 줄 ${imp.skipped.length}개 보기</summary><ul class="small">${imp.skipped.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></details>` : ""}
      <div class="warn" style="margin-top:12px"><i data-lucide="info"></i><div>반영하면 <b>과목 묶음이 위 목록으로 바뀝니다.</b> 지금 묶음에 들어 있던 수업은 지우지 않고 '묶음 없음'으로 남고, 신청 기간 규칙의 '② 어떤 과목?'은 다시 골라야 합니다.</div></div>
      <p class="small muted" style="margin:8px 0 0">'새 수업'은 학생 시간표에 아직 없는 수업이에요. 학생별 수강 정보(원생마스터)가 들어오기 전까지는 그 수업으로 신청할 학생이 없어요.</p><div class="row" style="display:flex;justify-content:flex-end;margin-top:8px"><button class="btn btn-primary" data-act="impApply" ${imp.courses.length ? "" : "disabled"}><i data-lucide="check"></i>이 목록으로 반영</button></div></div>` : ""}
  </section>`;
}
/* v15: 규칙의 추가 조건 — 정한 조건만 줄로 보이고, 안 정한 조건은 '+' 버튼으로 */
function extrasHTML(p, r, P, bundles, ds) {
  const xo = (k) => ui.xOpen === `${r.id}:${k}`;
  const row = (k, body) => `<div class="xrow2">${body}<button class="btn-link x-del" data-act="xDel" data-x="${k}" ${ds}>빼기</button></div>`;
  const rows = [], adds = [];
  const has = {
    proxyOnly: !!r.proxyOnly,
    sameTime: r.kind === "teacher" && !!r.sameTime,
    limits: !!r.limits?.on,
    listId: !!r.listId || xo("listId"),
    bans: (r.bans || []).length > 0 || xo("bans"),
    videoScope: r.kind === "video" && r.videoScope === "all",
    vswapSame: r.kind === "vswap" && !!r.vswapSame,
    videoMax: r.kind === "video" && !!r.videoMax,
    prereq: r.kind === "teacher" && (!!r.prereq || xo("prereq")),
    except: (r.except || []).length > 0 || xo("except"),
  };
  const allBans = [...new Set(Object.values(data.students).map((x) => x.ban).filter(Boolean))].sort();
  const letters = [...new Set(allBans.map((b) => b.charAt(0)))];
  const bans = r.bans || [];
  const banBox = () => `<div class="x-bans"><b>대상 반</b><span class="small muted">이 반 학생만 신청할 수 있어요${r.listId ? " (명단과 둘 다 맞아야 함)" : ""}</span>
    <div class="ban-grid">${letters.map((L) => { const whole = bans.includes(L); const subs = allBans.filter((b) => b.charAt(0) === L);
      return `<div class="ban-row ${whole || subs.some((b) => bans.includes(b)) ? "on" : ""}"><label class="ban-all"><input type="checkbox" data-rset="ban" data-v="${L}" ${ds} ${whole ? "checked" : ""}>${L}반 전체</label>
        ${subs.map((b) => `<label class="ban-sub"><input type="checkbox" data-rset="ban" data-v="${b}" ${ds} ${whole || bans.includes(b) ? "checked" : ""} ${whole ? "disabled" : ""}>${b.slice(1) || b}</label>`).join("")}</div>`; }).join("")}</div>
    ${bans.length ? `<p class="small" style="margin:6px 0 0">선택: <b>${esc(banText(bans))}</b> · ${Object.keys(data.students).filter((sid) => banOk(r, sid)).length}명</p>` : ""}</div>`;
  const def = [
    ["bans", "대상 반 지정", banBox],
    ["listId", "대상 명단 지정", () => `<label class="inline-sel">대상 학생<select data-rset="listId" ${ds}><option value="">명단 고르기</option>${(data.settings.lists || []).map((l) => `<option value="${l.id}" ${r.listId === l.id ? "selected" : ""}>'${esc(l.name)}' 명단만 (${l.ids.length}명)</option>`).join("")}</select></label>`],
    ["limits", "신청 개수 제한", () => `<div class="x-lim"><b>신청 개수 제한</b><span class="small muted">같은 그룹 안에서는 정한 과목 수까지만</span>${limitsBox(p, r)}</div>`, r.kind !== "vswap"],
    ["sameTime", "같은 시간대 수업만", () => `<span>같은 시간대 수업으로만 바꿀 수 있음</span>`, r.kind === "teacher"],
    ["prereq", "바꿀 수 있는 수업 제한", () => `<label class="inline-sel">바꿀 수 있는 수업<select data-rset="prereq" ${ds}><option value="">기간 고르기</option>${P.map((x) => `<option value="${x.id}" ${r.prereq === x.id ? "selected" : ""}>'${esc(x.name)}'${x.id === p.id ? "(이 기간)" : ""}에 영상으로 바꾼 수업만</option>`).join("")}</select></label>`, r.kind === "teacher"],
    ["vswapSame", "같은 과목 안에서만", () => `<span>같은 과목(묶음) 안의 수업 영상으로만 바꿀 수 있음</span>`, r.kind === "vswap"],
    ["videoMax", "영상 수업 최대 개수", () => `<label class="inline-sel">영상 수업은 최대<input type="number" min="1" max="20" data-rset="videoMax" ${ds} value="${r.videoMax || 4}" style="width:64px">개까지 <span class="small muted">(이미 영상으로 듣는 수업 포함)</span></label>`, r.kind === "video"],
    ["videoScope", "영상 범위 넓히기", () => `<span>고른 과목의 <b>모든 수업</b>을 영상으로 바꿀 수 있음 <span class="small muted">(빼면 '영상 허용'한 수업만)</span></span>`, r.kind === "video"],
    ["except", "예외 수업", () => `<span class="rule-except"><span>이 수업만 ${r.approval === "homeroom" ? "행정실 바로" : "담임 승인"}:</span>${(r.except || []).map((c) => `<span class="cchip">${esc(label(c))}<button class="cx" data-act="delExcept" ${ds} data-cid="${c}" aria-label="빼기"><i data-lucide="x"></i></button></span>`).join("")}
      <select data-rset="addExcept" ${ds}><option value="">수업 추가</option>${(r.kind === "vswap" ? vswapPool(r) : r.bundles.flatMap((bid) => bundles.find((b) => b.id === bid)?.courses || [])).filter((c) => !(r.except || []).includes(c)).map((c) => `<option value="${c}">${esc(label(c))}</option>`).join("")}</select></span>`],
    ["proxyOnly", "학생 화면에서 숨기기", () => `<span>선생님·행정실만 등록 <span class="small muted">(학생 화면에 안 보임)</span></span>`],
  ];
  def.forEach(([k, addLabel, body, ok = true]) => { if (!ok) return; if (has[k]) rows.push(row(k, body())); else adds.push(`<button class="x-add" data-act="xAdd" data-x="${k}" ${ds}>+ ${addLabel}</button>`); });
  return `${rows.length ? `<div class="xrows2">${rows.join("")}</div>` : `<p class="small muted" style="margin:0 0 8px">추가 조건 없음: 고른 과목의 모든 학생이 신청할 수 있어요.</p>`}<div class="x-adds">${adds.join("")}</div>`;
}
function periodsHTML() {
  const P = PER();
  const bundles = data.settings.bundles;
  const ruleCard = (p, r, idx) => {
    const open = ui.ruleOpen === r.id; const ds = `data-pid="${p.id}" data-rid="${r.id}"`;
    const chips = ruleChips(p, r);
    const head = `<div class="rcard-head" data-act="toggleRule" data-rid="${r.id}"><span class="rcard-no">${idx + 1}</span>
      <div class="rcard-txt"><div class="rcard-kind"><span class="kind-tag k-${r.kind}">${KIND_LABEL[r.kind]}</span>${r.proxyOnly ? '<span class="mini mute">직접 등록 전용</span>' : ""}</div>
        <p>${ruleSentence(p, r)}</p>${chips.length ? `<div class="rcard-chips">${chips.map((t) => `<span class="mini wait">${esc(t)}</span>`).join("")}</div>` : ""}</div>
      <span class="rcard-go">${open ? "접기" : "수정"} <i data-lucide="${open ? "chevron-up" : "chevron-down"}"></i></span></div>`;
    if (!open) return `<div class="rcard">${head}</div>`;
    return `<div class="rcard open">${head}<div class="rcard-body">
      <div class="step"><div class="step-t">① 무엇을 받나요?${helpIcon("kind")}</div>
        <div class="seg-r">${Object.entries(KIND_LABEL).map(([k, v]) => `<label class="${r.kind === k ? "on" : ""}"><input type="radio" name="kind-${r.id}" value="${k}" data-rset="kind" ${ds} ${r.kind === k ? "checked" : ""}>${v}</label>`).join("")}</div></div>
      ${r.kind === "vswap" ? `<p class="small muted" style="margin:0 0 4px">학생이 시간표에서 <b>영상으로 듣는 수업</b>을 하나 골라, ②에서 고른 과목의 다른 수업 영상으로 1:1로 바꿔요. 영상 수업 개수는 그대로예요.</p>` : ""}
      ${`<div class="step"><div class="step-t">② 어떤 과목?${helpIcon("ruleBundles")}</div>
        <div class="rule-bundles">${bundles.map((b) => `<label class="${r.bundles.includes(b.id) ? "on" : ""}"><input type="checkbox" data-rset="bundle" data-b="${b.id}" ${ds} ${r.bundles.includes(b.id) ? "checked" : ""}>${esc(b.name)}</label>`).join("")}</div></div>`}
      <div class="step"><div class="step-t">③ 누가 승인하나요?${helpIcon("approval")}</div>
        <div class="seg-r">${[["homeroom", "담임 승인 → 행정실"], ["admin", "행정실 바로 (담임 생략)"]].map(([k, v]) => `<label class="${r.approval === k ? "on" : ""}"><input type="radio" name="appr-${r.id}" value="${k}" data-rset="approval" ${ds} ${r.approval === k ? "checked" : ""}>${v}</label>`).join("")}</div></div>
      <div class="step extras"><div class="step-t">④ 추가 조건<span class="muted small" style="margin-left:6px;font-weight:400">필요할 때만</span>${helpIcon("extras")}</div>${extrasHTML(p, r, P, bundles, ds)}</div>
      <div class="rcard-foot"><label class="inline-sel small">${helpIcon("ruleCopy")}<select class="copy-to" data-rset="copyTo" ${ds} aria-label="이 규칙 복사"><option value="">이 규칙 복사…</option>${P.map((x) => `<option value="${x.id}">${x.id === p.id ? "같은 기간에 복사" : `'${esc(x.name)}'에 복사`}</option>`).join("")}</select></label>
        <button class="btn btn-ghost" data-act="delRule" ${ds}><i data-lucide="trash-2"></i>이 규칙 삭제</button>
        <button class="btn btn-primary" data-act="ruleDone" data-rid="${r.id}"><i data-lucide="check"></i>다 고쳤어요 (저장)</button></div>
    </div></div>`;
  };
  const dirty = !!ui.pDraft;
  return `${dirty ? `<div class="save-bar"><i data-lucide="pencil-line"></i><span><b>저장하지 않은 변경이 있습니다.</b> 학생 화면에는 아직 적용되지 않았습니다.</span><button class="btn btn-ghost" data-act="pCancel">변경 취소</button><button class="btn btn-primary" data-act="pSave"><i data-lucide="save"></i>저장</button></div>` : ""}
  <section class="card">${pageHead("calendar-range", "신청 기간", "period", `학생이 언제, 무엇을 신청할 수 있는지 정합니다. 오늘은 ${md(todayStr())}이고, <b>열림</b> 표시가 있는 기간만 학생에게 보입니다.`)}
    ${[...P].sort((a, b) => periodRank(a) - periodRank(b) || (periodRank(a) === 2 ? b.end.localeCompare(a.end) : a.start.localeCompare(b.start))).map((p) => { const ps = periodState(p); const cls = periodClass(p);
      const open = ps.on ? !(ui.periodFold || []).includes(p.id) : (ui.periodOpen || []).includes(p.id);
      if (!open) return `<div class="period ${cls} folded" data-act="togglePeriod" data-pid="${p.id}">
        <div class="pf-row"><b>${esc(p.name)}</b><span class="pill ${ps.tone}">${ps.label}</span><span class="small muted">${md(p.start)} ~ ${md(p.end)}</span>
          <span class="small muted pf-kinds">${p.rules.map((r) => KIND_LABEL[r.kind]).join(", ") || "규칙 없음"}</span><span class="bsum-go">펼치기 <i data-lucide="chevron-down"></i></span></div></div>`;
      return `<div class="period ${cls}">
      <div class="period-head">
        <input type="text" class="bundle-name" data-pset="name" data-pid="${p.id}" value="${esc(p.name)}" maxlength="30" aria-label="기간 이름">
        <span class="pill ${ps.tone}">${ps.on ? "열림 · " : ""}${ps.label}</span>
        <button class="btn btn-ghost" data-act="togglePeriod" data-pid="${p.id}"><i data-lucide="chevron-up"></i>접기</button></div>
      <div class="period-when">
        <span class="small muted">기간</span><input type="date" data-pset="start" data-pid="${p.id}" value="${p.start}" aria-label="시작일"><span class="muted">~</span><input type="date" data-pset="end" data-pid="${p.id}" value="${p.end}" aria-label="종료일">
        <span class="small muted" style="margin-left:8px">열고 닫기${helpIcon("periodState")}</span><select data-pset="force" data-pid="${p.id}" aria-label="열고 닫기"><option value="auto" ${p.force === "auto" ? "selected" : ""}>날짜대로</option><option value="open" ${p.force === "open" ? "selected" : ""}>지금 열기</option><option value="closed" ${p.force === "closed" ? "selected" : ""}>닫기</option></select>
        <span class="spacer-f"></span>
        <button class="btn btn-ghost" data-act="copyPeriod" data-pid="${p.id}"><i data-lucide="copy"></i>기간 복사</button>
        <button class="icon-x" data-act="delPeriod" data-pid="${p.id}" aria-label="기간 삭제"><i data-lucide="trash-2"></i></button></div>
      <div class="rules-t small muted">이 기간에 받는 신청 ${p.rules.length}개${helpIcon("rule")}</div>
      <div class="rcards">${p.rules.map((r, i) => ruleCard(p, r, i)).join("") || '<div class="empty">아직 규칙이 없습니다. 아래 버튼으로 추가하세요.</div>'}</div>
      <button class="btn btn-ghost" data-act="addRule" data-pid="${p.id}"><i data-lucide="plus"></i>규칙 추가</button>
    </div>`; }).join("")}
    <form class="add-row" data-form="period" style="margin-top:16px"><input type="text" maxlength="30" placeholder="새 기간 이름 (예: 2027 학기초)"><button class="btn btn-primary" type="submit"><i data-lucide="plus"></i>기간 만들기</button></form>
  </section>`;
}

/* ───── 설정 › 수업: 수업 하나에 대한 설정을 한 줄에 (묶음, 접수 상태, 영상 허용, 학생에게 보이기) ───── */
function clsFiltered() {
  const words = (ui.clsQ || "").trim().split(/\s+/).filter(Boolean);
  const fb = ui.clsB || "";
  return Object.keys(data.courses).filter((id) => {
    const b = bundleOf(id);
    if (fb === "none" ? b : fb && (!b || b.id !== fb)) return false;
    if (ui.clsF?.status && courseStatus(id) === "open") return false;
    if (ui.clsF?.video && !videoOk(id)) return false;
    if (ui.clsF?.hidden && !isHidden(id)) return false;
    return words.every((w) => `${label(id)} ${slotText(id)} ${b?.name || "묶음 없음"}`.includes(w));
  });
}
function clsRows() {
  const ids = clsFiltered();
  if (!ids.length) return `<div class="empty">조건에 맞는 수업이 없습니다.</div>`;
  const B = data.settings.bundles;
  const groups = [...B.map((b) => ({ id: b.id, name: b.name, ids: ids.filter((id) => b.courses.includes(id)) })), { id: "none", name: "묶음 없음 (변경 신청 안 받음)", ids: ids.filter((id) => !bundleOf(id)) }].filter((g) => g.ids.length);
  const row = (id) => { const c = data.courses[id], st = courseStatus(id), hid = isHidden(id), b = bundleOf(id);
    return `<tr class="${hid ? "is-hidden" : ""}">
      <td class="c-name"><b>${esc(c.subject)}</b> ${esc(c.section)}${isPartial(id) ? ' <span class="mini mute">일부 시간</span>' : ""}<div class="small muted">${esc(slotText(id))}</div></td>
      <td><select class="cls-b" data-clsb="${id}" aria-label="묶음"><option value="">묶음 없음</option>${B.map((x) => `<option value="${x.id}" ${b?.id === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></td>
      <td><span class="seg" role="radiogroup" aria-label="접수 상태">${Object.entries(COURSE_STATUS).map(([k, v]) => `<button type="button" class="seg-b ${k}" data-act="setStatus" data-cid="${id}" data-st="${k}" aria-pressed="${st === k}">${v.label}</button>`).join("")}</span></td>
      <td class="c-sw"><span class="switch-ui"><input type="checkbox" role="switch" data-video="${id}" ${videoOk(id) ? "checked" : ""} aria-label="영상 허용"><span class="knob"></span></span></td>
      <td class="c-sw"><span class="switch-ui"><input type="checkbox" role="switch" data-show="${id}" ${hid ? "" : "checked"} aria-label="학생에게 보이기"><span class="knob"></span></span></td></tr>`; };
  return `<div class="tbl-wrap"><table class="tbl cls-tbl"><thead><tr><th>수업 (과목 선생님 · 시간)</th><th>묶음${helpIcon("clsBundle")}</th><th>접수 상태${helpIcon("status")}</th><th>영상 허용${helpIcon("clsVideo")}</th><th>학생에게 보이기${helpIcon("hidden")}</th></tr></thead><tbody>
    ${groups.map((g) => `<tr class="g-row"><td colspan="5"><b>${esc(g.name)}</b> <span class="muted small">${g.ids.length}개</span>
      <span class="g-acts"><button class="link-btn" data-act="clsHide" data-g="${g.id}" data-on="0">이 묶음 모두 보이기</button><button class="link-btn" data-act="clsHide" data-g="${g.id}" data-on="1">모두 숨기기</button></span></td></tr>${g.ids.sort((a, b) => label(a).localeCompare(label(b), "ko")).map(row).join("")}`).join("")}
  </tbody></table></div>`;
}
function paintCls() { const a = document.getElementById("clsArea"); if (a) { a.innerHTML = clsRows(); icons(); const n = document.getElementById("clsCount"); if (n) n.textContent = `${clsFiltered().length}개`; } }
function classTableCard() {
  const all = Object.keys(data.courses), none = all.filter((id) => !bundleOf(id)).length;
  const f = ui.clsF || {};
  return `<section class="card">${pageHead("table-2", "수업 목록", "classTable")}
    <div class="cls-tools">
      <input type="text" id="clsQ" placeholder="과목, 선생님, 요일로 찾기 (예: 한국사, 류지수, 월)" value="${esc(ui.clsQ || "")}">
      <select id="clsB" aria-label="묶음으로 거르기"><option value="">모든 묶음</option>${data.settings.bundles.map((b) => `<option value="${b.id}" ${ui.clsB === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}<option value="none" ${ui.clsB === "none" ? "selected" : ""}>묶음 없음 (${none})</option></select>
      <span class="chips" style="margin:0">${[["status", "접수 상태 바뀐 것"], ["video", "영상 허용"], ["hidden", "숨긴 것"]].map(([k, t]) => `<button class="chip" data-act="clsF" data-k="${k}" aria-pressed="${!!f[k]}">${t}</button>`).join("")}</span>
      <span class="small muted" id="clsCount">${clsFiltered().length}개</span>
      <span class="g-acts"><button class="link-btn" data-act="clsHide" data-g="filtered" data-on="0">보이는 결과 모두 보이기</button><button class="link-btn" data-act="clsHide" data-g="filtered" data-on="1">모두 숨기기</button></span></div>
    <div id="clsArea">${clsRows()}</div>
  </section>`;
}

/* ───── 설정: 수업 접수 상태 ───── */
function statusRows(q) {
  const fS = !!ui.stOnly, fV = !!ui.stVideo; // 둘 다 끄면 전체, 하나만 켜면 그것만, 둘 다 켜면 둘 다 해당하는 수업만
  const words = q.trim().split(/\s+/).filter(Boolean);
  const ids = Object.keys(data.courses).filter((id) => !isPartial(id) && !isVideoOnly(id))
    .filter((id) => words.every((w) => `${label(id)} ${slotText(id)}`.includes(w)) && (!fS || courseStatus(id) !== "open") && (!fV || videoOk(id)))
    .sort((a, b) => label(a).localeCompare(label(b), "ko"));
  if (!ids.length) return `<p class="small muted">조건에 맞는 수업이 없습니다.</p>`;
  return ids.map((id) => `<div class="st-row"><span class="st-name">${esc(data.courses[id].subject)} ${esc(data.courses[id].section)} <span class="muted small">${esc(slotText(id))}</span></span>
    <span class="st-ctrl"><label class="toggle small vid-tog"><input type="checkbox" data-video="${id}" ${videoOk(id) ? "checked" : ""}>영상 허용</label>
    <span class="seg" role="radiogroup" aria-label="${esc(label(id))} 접수 상태">${Object.entries(COURSE_STATUS).map(([k, v]) => `<button type="button" class="seg-b ${k}" data-act="setStatus" data-cid="${id}" data-st="${k}" aria-pressed="${courseStatus(id) === k}">${v.label}</button>`).join("")}</span></span></div>`).join("");
}
function statusSetHTML() {
  const cs = data.settings.courseStatus || {};
  const nLive = Object.values(cs).filter((v) => v === "live").length, nClosed = Object.values(cs).filter((v) => v === "closed").length;
  return `<section class="card"><h2><i data-lucide="ticket"></i>수업 접수 상태와 영상 허용${helpIcon("status")}</h2>
    <div class="add-row" style="margin-bottom:12px"><input type="text" id="stSearch" placeholder="수업, 선생님, 요일로 찾기" value="${esc(ui.stQ || "")}">
      <label class="toggle small"><input type="checkbox" id="stOnly" ${ui.stOnly ? "checked" : ""}>접수 상태 바뀐 수업 <span class="muted">(${Object.keys(data.settings.courseStatus || {}).length})</span></label>
      <label class="toggle small"><input type="checkbox" id="stVideo" ${ui.stVideo ? "checked" : ""}>영상 허용 수업 <span class="muted">(${Object.keys(data.settings.videoOk || {}).length})</span></label></div>
    <div class="st-list" id="stList">${statusRows(ui.stQ || "")}</div>
  </section>`;
}

/* ───── 설정: 담임 구글 계정 연결 ───── */
// 역할은 자동: L&C담임은 시간표 시트, 수학담임은 반별 수학담임 설정에서 정해짐
function teacherRoles(name) {
  const lncN = Object.values(data.students).filter((st) => HR[st.lnc]?.name === name).length;
  const bans = Object.entries(data.settings.classMath).filter(([, id]) => HR[id]?.name === name).map(([b]) => b);
  const out = [];
  if (lncN) out.push(`L&C담임 (학생 ${lncN}명)`);
  if (bans.length) out.push(`수학담임 (${bans.join(", ")}반)`);
  return out;
}
const teacherNames = () => [...new Set(Object.values(HR).map((h) => h.name))].sort((a, b) => a.localeCompare(b, "ko"));
const accountOf = (name) => (data.settings.accounts || []).filter((a) => a.name === name).map((a) => a.email);
function accountsHTML() {
  const acc = data.settings.accounts || [];
  const names = teacherNames();
  const missing = names.filter((n) => teacherRoles(n).length && !accountOf(n).length);
  const noStu = names.filter((n) => !teacherRoles(n).length);
  return `<section class="card"><h2><i data-lucide="key-round"></i>담임 계정 연결 (구글 로그인)${helpIcon("accounts")}</h2>
    ${missing.length ? `<div class="warn"><i data-lucide="triangle-alert"></i><div><b>계정이 연결되지 않은 담임 ${missing.length}명</b>${missing.map(esc).join(", ")}: 로그인할 수 없어 신청을 확인하지 못합니다.</div></div>` : ""}
    ${noStu.length ? `<div class="warn"><i data-lucide="user-search"></i><div><b>담당 학생이 0명인 담임 ${noStu.length}명</b>${noStu.map(esc).join(", ")}: 학생 데이터(시간표 시트)의 L&amp;C담임·반별 수학담임 이름과 똑같은지 확인하세요. 계정은 미리 연결할 수 있지만 이름이 맞기 전까지는 신청이 오지 않습니다.</div></div>` : ""}
    <div class="wrap-x"><table class="set-table"><thead><tr><th>담임 이름</th><th>역할 (자동)</th><th>구글 계정</th><th></th></tr></thead><tbody>
    ${names.map((n) => { const em = accountOf(n); return `<tr><td data-label="담임"><b>${esc(n)}</b></td><td data-label="역할">${teacherRoles(n).map(esc).join("<br>") || `<span class="mini wait">담당 학생 없음</span>`}</td>
      <td data-label="구글 계정">${em.length ? em.map((e) => `<span class="acc">${esc(e)}<button class="cx" data-act="delAcc" data-email="${esc(e)}" aria-label="${esc(e)} 연결 해제"><i data-lucide="x"></i></button></span>`).join("") : `<span class="mini no">미연결</span>`}</td><td></td></tr>`; }).join("")}
    </tbody></table></div>
    <form class="add-row acc-form" data-form="acc" style="margin-top:12px">
      <select name="name" aria-label="담임 이름">${names.map((n) => `<option>${esc(n)}</option>`).join("")}</select>
      <input type="email" name="email" placeholder="선생님 구글 계정 (예: teacher@gmail.com)" required>
      <button class="btn btn-ghost" type="submit"><i data-lucide="link"></i>연결</button>
    </form>
  </section>`;
}

/* ───── 설정: 학생 화면에서 숨길 과목 ───── */
function hiddenHTML() {
  const hid = new Set(data.settings.hiddenSubjects || []);
  const cnt = {}, groupOf = {};
  Object.values(data.courses).forEach((c) => {
    cnt[c.subject] = (cnt[c.subject] || 0) + 1;
    const b = bundleOf(c.id); (groupOf[c.subject] ??= new Set()).add(b ? b.name : "기타 (묶음 없음)");
  });
  const groups = [...data.settings.bundles.map((b) => b.name), "기타 (묶음 없음)"]
    .map((g) => ({ g, subs: Object.keys(cnt).filter((sub) => groupOf[sub].has(g)).sort((a, b) => a.localeCompare(b, "ko")) })).filter((x) => x.subs.length);
  return `<section class="card"><h2><i data-lucide="eye-off"></i>학생 화면에서 숨길 과목${helpIcon("hidden")}</h2>
    <div class="hide-tools"><input type="text" id="hideQ" placeholder="과목 이름으로 찾기" value="${esc(ui.hideQ || "")}">
      <label class="toggle small"><input type="checkbox" id="hideOnly" ${ui.hideOnly ? "checked" : ""}>숨긴 과목만 보기</label>
      <button class="btn btn-ghost" data-act="hideAll" data-on="1">전체 숨기기</button><button class="btn btn-ghost" data-act="hideAll" data-on="0">전체 보이기</button></div>
    <div class="hide-groups" id="hideGroups">${groups.map(({ g, subs }) => `<div class="hide-g"><div class="hide-gh"><b>${esc(g)}</b><span class="muted small">${subs.filter((x) => hid.has(x)).length}/${subs.length} 숨김</span></div>
      <ul>${subs.map((sub) => `<li data-sub="${esc(sub)}" data-g="${esc(g)}" class="${hid.has(sub) ? "on" : ""}"><label><input type="checkbox" data-hide="${esc(sub)}" ${hid.has(sub) ? "checked" : ""}><span>${esc(sub)}</span><span class="muted small">${cnt[sub]}개 수업</span></label></li>`).join("")}</ul></div>`).join("")}</div>
  </section>`;
}
function filterHide() {
  const q = (ui.hideQ || "").trim(), only = !!ui.hideOnly;
  document.querySelectorAll("#hideGroups li").forEach((li) => { li.hidden = (q && !li.dataset.sub.includes(q) && !li.dataset.g.includes(q)) || (only && !li.classList.contains("on")); });
  document.querySelectorAll("#hideGroups .hide-g").forEach((g) => { g.hidden = ![...g.querySelectorAll("li")].some((li) => !li.hidden); });
}

/* ───── 설정: 반별 수학담임 ───── */
function classMathHTML() {
  const cm = data.settings.classMath;
  const counts = {};
  Object.keys(data.students).forEach((sid) => { const b = banLetter(sid); if (b) counts[b] = (counts[b] || 0) + 1; });
  const bans = [...new Set([...Object.keys(cm), ...Object.keys(counts)])].sort();
  const maths = Object.entries(HR).filter(([, h]) => h.type === "math");
  const missing = bans.filter((b) => counts[b] && !cm[b]);
  return `<section class="card"><h2><i data-lucide="calculator"></i>반별 수학담임${helpIcon("classMath")}</h2>
    ${missing.length ? `<div class="warn"><i data-lucide="triangle-alert"></i><div><b>수학담임이 비어 있는 반: ${missing.map((b) => `${esc(b)}반 (${counts[b]}명)`).join(", ")}</b>이 반 학생의 수학 신청은 L&C담임에게 갑니다. 윈터스쿨처럼 수학담임이 없는 시즌이면 그대로 두세요.</div></div>` : ""}
    <div class="wrap-x"><table class="set-table"><thead><tr><th>반</th><th>학생 수</th><th>수학담임</th><th></th></tr></thead><tbody>
    ${bans.map((b) => `<tr><td data-label="반"><b>${esc(b)}반</b></td><td data-label="학생 수">${counts[b] || 0}명</td>
      <td data-label="수학담임"><select data-cm="${esc(b)}"><option value="">미지정</option>${maths.map(([id, h]) => `<option value="${id}" ${cm[b] === id ? "selected" : ""}>${esc(h.name)}</option>`).join("")}</select></td>
      <td>${counts[b] ? "" : `<button class="icon-x" data-act="delBan" data-ban="${esc(b)}" aria-label="${esc(b)}반 삭제"><i data-lucide="x"></i></button>`}</td></tr>`).join("")}
    </tbody></table></div>
    <details class="paste-d"><summary>시트에서 붙여넣기 (반 · 수학담임)</summary>
      <form data-form="cmPaste"><textarea rows="4" placeholder="한 줄에 한 반씩: 반 [탭] 수학담임&#10;K	김수학&#10;D	이수학"></textarea>
      <p class="small muted" style="margin:4px 0 8px">구글 시트에서 두 열(반, 수학담임)을 복사해 붙여넣으세요. 명단에 없는 이름은 수학담임 명단에 자동으로 추가됩니다.</p>
      <button class="btn btn-ghost" type="submit"><i data-lucide="clipboard-paste"></i>반영하기</button></form></details>
    <form class="add-row" data-form="ban" style="margin-top:12px"><input type="text" maxlength="2" placeholder="새 반 코드 (예: S)"><button class="btn btn-ghost" type="submit"><i data-lucide="plus"></i>반 추가</button></form>
    <div class="mt-box"><div class="step-t">수학담임 명단 ${maths.length}명${helpIcon("mathTeachers")}</div>
      <div class="slist-ids">${maths.map(([id, h]) => { const bs = Object.entries(cm).filter(([, v]) => v === id).map(([b]) => b); return `<span class="cchip">${esc(h.name)}${bs.length ? ` <span class="muted">(${bs.join(", ")}반)</span>` : ""}<button class="cx" data-act="delMath" data-id="${id}" aria-label="${esc(h.name)} 삭제"><i data-lucide="x"></i></button></span>`; }).join("")}</div>
      <form class="add-row" data-form="math" style="margin-top:8px"><input type="text" maxlength="200" placeholder="새 수학담임 이름 (여러 명은 쉼표로)"><button class="btn btn-ghost" type="submit"><i data-lucide="user-plus"></i>수학담임 추가</button></form></div>
  </section>`;
}

function lncHTML() { // v17: L&C담임 명단
  const ls = Object.entries(HR).filter(([, h]) => h.type === "lnc");
  const cnt = (id) => Object.values(data.students).filter((s) => s.lnc === id).length;
  return `<section class="card"><h2><i data-lucide="users"></i>L&amp;C담임 명단 ${ls.length}명</h2>
    <p class="small muted" style="margin:0 0 8px">학생별 L&amp;C담임은 학생 데이터(나중에 원생마스터 L&amp;C 열)에서 연결됩니다.</p>
    <div class="slist-ids">${ls.map(([id, h]) => `<span class="cchip">${esc(h.name)} <span class="muted">(${cnt(id)}명)</span><button class="cx" data-act="delLnc" data-id="${id}" aria-label="${esc(h.name)} 삭제"><i data-lucide="x"></i></button></span>`).join("") || '<span class="small muted">없음</span>'}</div>
    <form class="add-row" data-form="lnc" style="margin-top:8px"><input type="text" maxlength="200" placeholder="새 L&amp;C담임 이름 (여러 명은 쉼표로)"><button class="btn btn-ghost" type="submit"><i data-lucide="user-plus"></i>L&amp;C담임 추가</button></form>
  </section>`;
}
/* ───── 내 고정문구 (사용자별) ───── */
const phraseKind = () => (ui.role === "admin" ? "admin" : "homeroom");
const phraseOwner = () => ui.role; // 담임은 사람별, 행정실은 공용 계정 기준
const myPhrases = () => data.myPhrases[phraseOwner()] ?? [...data.settings.phrases[phraseKind()]];
function setMyPhrases(list) { data.myPhrases[phraseOwner()] = list; }
function myPhrasesPanel() {
  const list = myPhrases();
  const custom = !!data.myPhrases[phraseOwner()];
  return `<details class="mine" id="mine" ${ui.mineOpen ? "open" : ""}><summary><i data-lucide="message-square-text"></i>내 고정문구 ${list.length}개 ${custom ? '<span class="mini wait">직접 수정함</span>' : '<span class="mini mute">기본 문구</span>'}</summary>
    ${list.length ? `<ul class="phrase-admin">${list.map((p, i) => `<li><span>${esc(p)}</span><button class="icon-x" data-act="delMine" data-i="${i}" aria-label="삭제"><i data-lucide="x"></i></button></li>`).join("")}</ul>` : `<div class="empty" style="margin-bottom:12px">고정문구가 없습니다. 아래에서 추가하세요.</div>`}
    <form class="add-row" data-form="mine"><input type="text" maxlength="100" placeholder="새 고정문구"><button class="btn btn-ghost" type="submit"><i data-lucide="plus"></i>추가</button></form>
    <div class="mine-foot"><span class="small muted">의견란 위에 버튼으로 나타납니다. 내 화면에만 적용됩니다.</span>${custom ? `<button class="link-btn" data-act="resetMine">기본 문구로 되돌리기</button>` : ""}</div></details>`;
}

function settingsHTML() {
    const phraseCard = (kind, title) => `<section class="phrase-sec"><div class="step-t">${title}</div>
    ${data.settings.phrases[kind].length ? `<ul class="phrase-admin">${data.settings.phrases[kind].map((p, i) => `<li><span>${esc(p)}</span><button class="icon-x" data-act="delPhrase" data-kind="${kind}" data-i="${i}" aria-label="삭제"><i data-lucide="x"></i></button></li>`).join("")}</ul>` : `<div class="empty" style="margin-bottom:12px">등록된 고정문구가 없습니다.</div>`}
    <form class="add-row" data-form="phrase" data-kind="${kind}"><input type="text" maxlength="100" placeholder="새 고정문구"><button class="btn btn-ghost" type="submit"><i data-lucide="plus"></i>추가</button></form></section>`;
  const bundles = data.settings.bundles;
  const all = Object.values(data.courses);
  const unassigned = all.filter((c) => !bundleOf(c.id));
  const addOptions = (b) => {
    const free = unassigned.map((c) => `<option value="${c.id}">${esc(label(c.id))}</option>`).join("");
    const others = bundles.filter((x) => x.id !== b.id && x.courses.length).map((x) => `<optgroup label="${esc(x.name)} 묶음에서 옮기기">${x.courses.map((cid) => `<option value="${cid}">${esc(label(cid))}</option>`).join("")}</optgroup>`).join("");
    return `<option value="">수업 추가</option>${free ? `<optgroup label="묶음 없는 수업">${free}</optgroup>` : ""}${others}`;
  };
  const sub = [["period", "신청 기간", "언제, 어떤 신청을 받을지", "calendar-range"], ["bundle", "수업", "묶음·마감·영상 허용·숨김", "layers"], ["list", "대상 명단", "특정 학생만 신청받을 때", "users"], ["people", "담임·담당자", "담임 배정, 행정실 담당자", "user-cog"], ["text", "안내 문구", "학생에게 보이는 문장", "message-square-text"], ["features", "기능 켜고 끄기", "평소엔 바꿀 일 없음", "toggle-right"]];
  if (ui.setTab === "status") ui.setTab = "bundle";
  const head = `<nav class="set-nav" aria-label="설정 메뉴">${sub.map(([k, l, d, ic]) => `<button class="set-nav-b" data-act="setTab" data-k="${k}" aria-pressed="${ui.setTab === k}"><i data-lucide="${ic}"></i><span><b>${l}</b><small>${d}</small></span></button>`).join("")}</nav>`;
  if (ui.setTab === "features") return wrapSet(head, featuresHTML());
  if (ui.setTab === "period") return wrapSet(head, periodsHTML());
  if (ui.setTab === "list") return wrapSet(head, listsHTML());

  if (ui.setTab === "people") return wrapSet(head, `<div class="set-grid">${crossHTML()}${accountsHTML()}${classMathHTML()}${lncHTML()}${staffHTML()}</div>`);
  if (ui.setTab === "text") return wrapSet(head, `<div class="set-grid">${textsHTML()}
    <section class="card"><h2><i data-lucide="message-square-text"></i>선생님 의견 버튼 문구${helpIcon("phrases")}</h2>
      <div class="grid-2" style="margin:0">${phraseCard("homeroom", "담임 화면")}${phraseCard("admin", "행정실 화면")}</div></section></div>`);
  return wrapSet(head, `<div class="set-grid">${importCardHTML()}
    <section class="card">${pageHead("layers", "과목 묶음", "bundle")}
      <div class="bsum-list">${bundles.map((b, bi) => ui.bundleOpen !== b.id ? `<div class="bsum" data-act="toggleBundle" data-bid="${b.id}">
          <span class="bsum-no">${bi + 1}</span><b class="bsum-name">${esc(b.name)}</b>
          <span class="bsum-meta">수업 ${b.courses.length}개 · ${b.route === "math" ? "수학담임" : "L&amp;C담임"}에게${b.numbered ? " · 선택1·2로 표시" : ""}${b.blockMsg ? " · 안내 문구 있음" : ""}${b.studyOk ? " · 자습 가능" : ""}</span>
          <span class="bsum-ord"><button class="icon-x" data-act="moveBundle" data-bid="${b.id}" data-dir="-1" ${bi === 0 ? "disabled" : ""} aria-label="앞으로"><i data-lucide="chevron-up"></i></button><button class="icon-x" data-act="moveBundle" data-bid="${b.id}" data-dir="1" ${bi === bundles.length - 1 ? "disabled" : ""} aria-label="뒤로"><i data-lucide="chevron-down"></i></button></span>
          <span class="bsum-go">수정 <i data-lucide="chevron-right"></i></span></div>`
        : `<div class="bundle open"><span class="bundle-no">${bi + 1}</span>
        <div class="bundle-head"><input type="text" class="bundle-name" data-bset="name" data-bid="${b.id}" value="${esc(b.name)}" maxlength="20" aria-label="묶음 이름">
          <button class="icon-x" data-act="moveBundle" data-bid="${b.id}" data-dir="-1" ${bi === 0 ? "disabled" : ""} aria-label="${esc(b.name)} 앞으로"><i data-lucide="chevron-up"></i></button>
          <button class="icon-x" data-act="moveBundle" data-bid="${b.id}" data-dir="1" ${bi === bundles.length - 1 ? "disabled" : ""} aria-label="${esc(b.name)} 뒤로"><i data-lucide="chevron-down"></i></button>
          <button class="icon-x" data-act="delBundle" data-bid="${b.id}" aria-label="${esc(b.name)} 묶음 삭제"><i data-lucide="trash-2"></i></button>
          <button class="btn btn-ghost" data-act="toggleBundle" data-bid="${b.id}">접기</button></div>
        <div class="bundle-opts">
          <label class="inline-sel">보낼 담임${helpIcon("bundleRoute")}<select data-bset="route" data-bid="${b.id}"><option value="math" ${b.route === "math" ? "selected" : ""}>수학담임</option><option value="lnc" ${b.route === "lnc" ? "selected" : ""}>L&amp;C담임</option></select></label>
          <label class="toggle small"><input type="checkbox" data-bset="numbered" data-bid="${b.id}" ${b.numbered ? "checked" : ""}>학생 화면에 '${esc(b.name)} 선택1, 선택2'로 나눠 보이기</label>${helpIcon("numbered")}</div>
        <label class="small bm-l">신청 안 받을 때 학생 안내${helpIcon("blockMsg")}</label>
        <input type="text" class="block-msg-in" data-bset="blockMsg" data-bid="${b.id}" value="${esc(b.blockMsg || "")}" maxlength="100" placeholder="신청을 받지 않을 때 학생에게 보여줄 문구 (비우면 기본 문구)">
        <div class="small bm-l">들어 있는 수업 ${b.courses.length}개 <button class="link-btn" data-act="clsShowBundle" data-bid="${b.id}">아래 수업 표에서 보기·바꾸기</button></div>
        ${b.courses.length < 2 ? `<span class="small" style="color:var(--warn)">수업이 2개 이상 있어야 수업 변경을 할 수 있습니다</span>` : ""}
      </div>`).join("")}</div>
      <form class="add-row" data-form="newBundle" style="margin-top:16px"><input type="text" maxlength="20" placeholder="새 묶음 이름 (예: 수학 심화)"><button class="btn btn-ghost" type="submit"><i data-lucide="plus"></i>묶음 만들기</button></form>
    </section>
    ${classTableCard()}
  </div>`);
}
const wrapSet = (nav, body) => `<div class="set-layout">${nav}<div class="set-body">${body}</div></div>`;
function crossHTML() {
  const v = data.settings.crossProxy || "ask";
  const opt = (k, t, d) => `<label class="radio-card ${v === k ? "on" : ""}"><input type="radio" name="crossProxy" value="${k}" ${v === k ? "checked" : ""}><span><b>${t}</b><small>${d}</small></span></label>`;
  return `<section class="card"><h2><i data-lucide="arrow-left-right"></i>담임이 다른 담임 과목을 직접 등록할 때${helpIcon("cross")}</h2>
    <div class="radio-cards">${opt("ask", "상대 담임에게 승인 요청", "수학담임에게 승인 요청이 가고, '선생님 등록'으로 표시됩니다.")}${opt("self", "등록한 담임 승인으로 처리", "상대 담임 승인 없이 바로 행정실로 넘어갑니다.")}${opt("hide", "본인 담당 과목만 보이기", "다른 담임 과목은 직접 등록 화면에 나오지 않습니다.")}</div>
  </section>`;
}
function staffHTML() {
  return `<section class="card"><h2><i data-lucide="users"></i>행정실 처리 담당자${helpIcon("staff")}</h2>
      ${data.settings.staff.length ? `<ul class="phrase-admin">${data.settings.staff.map((n, i, arr) => `<li><span>${esc(n)}${n === data.currentStaff ? ' <span class="mini ok">지금 선택됨</span>' : ""}</span>
        <button class="icon-x" data-act="moveStaff" data-i="${i}" data-dir="-1" ${i === 0 ? "disabled" : ""} aria-label="${esc(n)} 위로"><i data-lucide="chevron-up"></i></button>
        <button class="icon-x" data-act="moveStaff" data-i="${i}" data-dir="1" ${i === arr.length - 1 ? "disabled" : ""} aria-label="${esc(n)} 아래로"><i data-lucide="chevron-down"></i></button>
        <button class="icon-x" data-act="delStaff" data-i="${i}" aria-label="${esc(n)} 삭제"><i data-lucide="x"></i></button></li>`).join("")}</ul>`
        : `<div class="warn"><i data-lucide="triangle-alert"></i><div><b>담당자가 없으면 승인과 반려를 할 수 없습니다. 이름을 추가하세요.</b></div></div>`}
      <form class="add-row" data-form="staff"><input type="text" maxlength="20" placeholder="새 담당자 이름"><button class="btn btn-ghost" type="submit"><i data-lucide="user-plus"></i>추가</button></form>
    </section>`;
}


const tabsHTML = (tabs) => `<nav class="tabs" role="tablist">${tabs.map(([k, l, n]) => `<button class="tab" role="tab" data-act="tab" data-tab="${k}" aria-selected="${ui.tab === k}">${l}${n !== undefined ? `<span class="count ${n ? "" : "zero"}">${n}</span>` : ""}</button>`).join("")}</nav>`;

function render() {
  const drafts = {}; $app.querySelectorAll("textarea[data-comment],textarea[data-memo]").forEach((t) => { if (t.value) drafts[(t.dataset.comment ? "c:" + t.dataset.comment : "m:" + t.dataset.memo)] = t.value; });
  renderChrome();
  if (ui.role === "student") renderStudent(); else if (isHR()) renderHomeroom(); else renderAdmin();
  Object.entries(drafts).forEach(([k, v]) => { const [kind, id] = [k.slice(0, 1), k.slice(2)]; const t = $app.querySelector(`textarea[data-${kind === "c" ? "comment" : "memo"}="${id}"]`); if (t) { t.value = v; t.closest("details")?.setAttribute("open", ""); const hid = t.closest("[hidden]"); if (hid) { hid.hidden = false; ui.noteOpen = id; } } });
  const n = ui.role === "student" ? 0 : waitingFor(ui.role);
  document.title = (n ? `(${n}) ` : "") + "QUETTA 과목 변경 신청 미리보기 v11 (실제 데이터)";
  icons(); ui.flash = null;
  if (document.getElementById("hideGroups")) filterHide();
}

/* ───── 동작 ───── */
function resetView() {
  ui.proxySid = ""; ui.ruleId = null; ui.formFrom = "";
  ui.openId = null; ui.sel = new Set(); ui.sort = null;
  ui.tab = "pending"; ui.filter = "all"; ui.search = ""; ui.mineOpen = false; ui.myFilter = "all"; ui.mySearch = "";
  render();
}

function processedMsg(r) {
  const last = [...r.history].reverse().find((h) => h.role !== "시스템");
  const who = last ? `${last.role}${last.name ? " " + last.name : ""}` : "";
  const act = last && /^승인, 디멤버 반영|^승인 \(DSA/.test(last.action) ? "승인(DSA 처리 확인)" : last?.action;
  return `이미 처리된 신청입니다.\n${who ? `${who}님이 ${fmt(last.at)}에 ${act}했습니다.` : `현재 상태: ${statusMeta(r).label}`}`;
}
$app.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-act]"); if (!el) return;
  load(); // 다른 담당자나 다른 창에서 바뀐 내용을 덮어쓰지 않도록 항상 최신 데이터를 읽고 시작
  const r = data.requests.find((x) => x.id === el.dataset.id);
  if (el.dataset.status && r && r.status !== el.dataset.status) {
    await alertBox(processedMsg(r)); render(); return;
  }
  switch (el.dataset.act) {
    case "toggleRow": {
      if (e.target.closest("a,button,input,select,textarea,label,details")) return;
      ui.openId = ui.openId === el.dataset.id ? null : el.dataset.id;
      if (ui.role === "student") paintMine(); else render();
      return;
    }
    case "sort": {
      const k = el.dataset.key, def = +el.dataset.def, cur = ui.sort?.key || "date", curDir = ui.sort?.key ? ui.sort.dir : def;
      ui.sort = { key: k, dir: cur === k ? -curDir : (k === "date" ? def : 1) }; // 같은 열을 다시 누르면 오름/내림 전환
      if (ui.role === "student") paintMine(); else render(); return;
    }
    case "selRow": { el.checked ? ui.sel.add(el.dataset.id) : ui.sel.delete(el.dataset.id); render(); return; }
    case "selAll": {
      const ids = data.requests.filter((r) => isHR() ? (r.status === "pending_homeroom" && r.homeroom === ui.role) : r.status === "pending_admin").map((r) => r.id);
      ui.sel = el.checked ? new Set(ids) : new Set(); render(); return;
    }
    case "bulkApprove": {
      const ids = [...ui.sel];
      if (!ids.length) return;
      if (!isHR()) { await bulkApproveAdmin(ids); return; }
      if (!await confirmBox(`선택한 ${ids.length}건을 승인할까요? 학생에게 보낼 의견 없이 승인됩니다. 의견이 필요한 건은 줄을 펼쳐 따로 승인하세요.`, `${ids.length}건 승인`)) return;
      load();
      let ok = 0, skip = 0; const at = nowISO(), name = HR[ui.role].name, role = HR_TYPE[HR[ui.role].type];
      ids.forEach((id) => {
        const rr = data.requests.find((x) => x.id === id);
        if (!rr || rr.status !== "pending_homeroom" || rr.homeroom !== ui.role) { skip++; return; }
        rr.homeroomDecision = { at, name, result: "approved", comment: "", memo: "" };
        rr.status = "pending_admin";
        rr.history.push({ at, role, name, action: "승인 (일괄)" });
        ok++;
      });
      ui.sel = new Set(); ui.openId = null;
      toast(skip ? `${ok}건 승인했습니다. ${skip}건은 이미 처리되어 건너뛰었습니다.` : `${ok}건 승인했습니다. 행정실로 넘어갔습니다.`); break;
    }
    case "pickRule": { if (el.disabled) return; ui.ruleId = el.dataset.rule; repaintForm(); return; }
    case "pickFrom": {
      ui.formFrom = el.dataset.id; ui.ruleId = null; repaintForm();
      if (ui.formFrom && window.matchMedia("(max-width: 860px)").matches) document.getElementById("formCard").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    case "myFilter": ui.myFilter = el.dataset.f; paintMine(); return;
    case "tab": {
      if (ui.pDraft && ui.tab === "settings" && el.dataset.tab !== "settings") {
        const ok = await dialog("신청 기간에 저장하지 않은 변경이 있습니다. 저장할까요?", { okText: "저장하고 이동", cancelText: "저장 안 하고 이동" });
        if (ok) { if (commitP() === "bad") return; } else { ui.pDraft = null; ui.ruleOpen = null; }
      }
      ui.tab = el.dataset.tab; break;
    }
    case "filter": ui.filter = el.dataset.f; break;
    case "phrase": {
      const t = $app.querySelector(`textarea[data-comment="${r.id}"]`);
      const p = myPhrases()[+el.dataset.i];
      t.value = t.value.trim() ? `${t.value.trim()} ${p}` : p; t.focus(); return;
    }
    case "delMine": { const l = myPhrases(); l.splice(+el.dataset.i, 1); setMyPhrases(l); ui.mineOpen = true; toast("고정문구를 삭제했습니다."); break; }
    case "resetMine": delete data.myPhrases[phraseOwner()]; ui.mineOpen = true; toast("기본 문구로 되돌렸습니다."); break;
    case "removeCourse": { const b = data.settings.bundles.find((x) => x.id === el.dataset.bid); b.courses = b.courses.filter((c) => c !== el.dataset.cid); toast(`${label(el.dataset.cid)}을(를) 묶음에서 뺐습니다.`); break; }
    case "delBundle": {
      const b = data.settings.bundles.find((x) => x.id === el.dataset.bid);
      if (!await confirmBox(`${b.name} 묶음을 삭제할까요? 들어 있던 수업은 묶음 없는 수업이 됩니다.`, "삭제")) return;
      data.settings.bundles = data.settings.bundles.filter((x) => x !== b); toast(`${b.name} 묶음을 삭제했습니다.`); break;
    }
    case "delAcc": {
      const a = (data.settings.accounts || []).find((x) => x.email === el.dataset.email);
      if (!a || !await confirmBox(`${a.name} 선생님의 ${a.email} 연결을 해제할까요? 이 계정으로는 더 이상 로그인할 수 없습니다.`, "해제")) return;
      data.settings.accounts = data.settings.accounts.filter((x) => x !== a); toast("계정 연결을 해제했습니다."); break;
    }
    case "setStatus": {
      data.settings.courseStatus = data.settings.courseStatus || {};
      if (el.dataset.st === "open") delete data.settings.courseStatus[el.dataset.cid]; else data.settings.courseStatus[el.dataset.cid] = el.dataset.st;
      save(); if (document.getElementById("clsArea")) paintCls(); else { const sl = document.getElementById("stList"); if (sl) sl.innerHTML = statusRows(ui.stQ || ""); } icons();
      toast(`${label(el.dataset.cid)}: ${COURSE_STATUS[el.dataset.st].label}`); return;
    }
    case "clsF": { ui.clsF = { ...(ui.clsF || {}), [el.dataset.k]: !(ui.clsF || {})[el.dataset.k] }; el.setAttribute("aria-pressed", String(ui.clsF[el.dataset.k])); paintCls(); return; }
    case "clsShowBundle": { ui.clsB = el.dataset.bid; ui.clsQ = ""; ui.clsF = {}; render(); document.getElementById("clsArea")?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    case "clsHide": {
      const on = el.dataset.on === "1", g = el.dataset.g;
      const ids = g === "filtered" ? clsFiltered() : g === "none" ? clsFiltered().filter((id) => !bundleOf(id)) : clsFiltered().filter((id) => bundleOf(id)?.id === g);
      if (on && ids.length > 10 && !await confirmBox(`수업 ${ids.length}개를 학생 화면에서 숨길까요?`, "숨기기")) return;
      const set = new Set(data.settings.hiddenCourses || []); ids.forEach((id) => (on ? set.add(id) : set.delete(id)));
      data.settings.hiddenCourses = [...set]; save(); paintCls(); toast(`수업 ${ids.length}개를 ${on ? "숨겼습니다" : "보이게 했습니다"}.`); return;
    }
    case "hideAll": {
      const on = el.dataset.on === "1";
      if (on && !await confirmBox("모든 과목을 학생 화면에서 숨길까요? 학생에게 수업이 하나도 보이지 않게 됩니다.", "모두 숨기기")) return;
      data.settings.hiddenSubjects = on ? [...new Set(Object.values(data.courses).map((c) => c.subject))] : [];
      toast(on ? "모든 과목을 숨겼습니다. 보여줄 과목만 체크를 해제하세요." : "숨긴 과목을 모두 해제했습니다."); break;
    }
    case "setTab": {
      if (ui.pDraft && el.dataset.k !== "period") {
        const ok = await dialog("신청 기간에 저장하지 않은 변경이 있습니다. 저장할까요?", { okText: "저장하고 이동", cancelText: "저장 안 하고 이동" });
        if (ok) { if (commitP() === "bad") return; } else { ui.pDraft = null; ui.ruleOpen = null; }
      }
      ui.setTab = el.dataset.k; render(); return;
    }
    case "impRead": { ui.impText = document.getElementById("impText")?.value || ""; ui.imp = ui.impText.trim() ? parseCourseSheet(ui.impText) : { error: "붙여넣은 내용이 없습니다." }; render(); return; }
    case "impCancel": ui.imp = null; ui.impText = ""; render(); return;
    case "impApply": {
      const imp = ui.imp; if (!imp || imp.error) return;
      if (!imp.bundles.length || !imp.courses.length) { await alertBox("읽은 수업이 없습니다. 지금 묶음은 그대로 둡니다. 시트에서 수업 줄까지 함께 복사했는지 확인해 주세요."); return; }
      if (!await confirmBox(`과목 묶음을 시트 기준 ${imp.bundles.length}개로 바꾸고 수업 ${imp.courses.length}개를 넣을까요? 신청 기간 규칙의 과목은 다시 골라야 합니다.`, "반영")) return;
      load();
      const stamp = Date.now().toString(36); let n = 0, reused = 0;
      data.settings.bundles = imp.bundles.map((b, bi) => ({ id: `b-${stamp}-${bi}`, name: b.name, area: b.area, route: b.route, studyOk: b.study, sheetGroup: b.key,
        courses: b.courses.map((x) => { const same = sameCourseId(x); if (same) { data.courses[same].combo = x.combo; reused++; return same; } const id = `k${stamp}-${n++}`; data.courses[id] = { id, subject: x.subject, section: x.section, teacher: "", combo: x.combo, slots: x.slots }; return id; }) }));
      const ids = new Set(data.settings.bundles.map((b) => b.id));
      (data.settings.periods || []).forEach((p) => p.rules.forEach((r) => { r.bundles = (r.bundles || []).filter((x) => ids.has(x)); }));
      ui.imp = null; ui.impText = ""; save(); render();
      toast(`묶음 ${data.settings.bundles.length}개를 만들었습니다. (지금 학생 시간표와 같은 수업 ${reused}개, 새 수업 ${n}개) 신청 기간에서 규칙의 과목을 골라 주세요.`); return;
    }
    case "delLnc": {
      const id = el.dataset.id, name = HR[id]?.name;
      const n = Object.values(data.students).filter((x) => x.lnc === id).length;
      const busy = data.requests.filter((r) => r.homeroom === id && r.status === "pending_homeroom").length;
      if (busy) { await alertBox(`${name} 선생님이 처리할 승인 대기 신청이 ${busy}건 있어 지금은 삭제할 수 없습니다.`); return; }
      if (!await confirmBox(`${name} 선생님을 L&C담임 명단에서 삭제할까요?${n ? ` 담당 학생 ${n}명은 L&C담임이 비게 됩니다.` : ""}`, "삭제")) return;
      load(); data.settings.lncTeachers = data.settings.lncTeachers.filter((x) => x !== name); syncMathHR(); break;
    }
    case "delMath": {
      const id = el.dataset.id, name = HR[id]?.name;
      const busy = data.requests.filter((r) => r.homeroom === id && r.status === "pending_homeroom").length;
      if (busy) { await alertBox(`${name} 선생님이 처리할 승인 대기 신청이 ${busy}건 있어 지금은 삭제할 수 없습니다. 먼저 처리하거나 다른 선생님으로 반을 옮겨주세요.`); return; }
      const bans = Object.entries(data.settings.classMath).filter(([, v]) => v === id).map(([b]) => b);
      if (!await confirmBox(`${name} 선생님을 수학담임 명단에서 삭제할까요?${bans.length ? ` ${bans.join(", ")}반은 '미지정'이 됩니다.` : ""}`, "삭제")) return;
      bans.forEach((b) => { data.settings.classMath[b] = ""; });
      data.settings.mathTeachers = data.settings.mathTeachers.filter((n) => n !== name); syncMathHR();
      toast(`${name} 선생님을 삭제했습니다.`); break;
    }
    case "togglePeriod": {
      const p = PER().find((x) => x.id === el.dataset.pid); const on = periodState(p).on;
      if (on) ui.periodFold = (ui.periodFold || []).includes(p.id) ? ui.periodFold.filter((x) => x !== p.id) : [...(ui.periodFold || []), p.id];
      else ui.periodOpen = (ui.periodOpen || []).includes(p.id) ? ui.periodOpen.filter((x) => x !== p.id) : [...(ui.periodOpen || []), p.id];
      render(); return;
    }
    case "phraseEdit": ui.phraseEdit = !ui.phraseEdit; render(); return;
    case "proxyClear": ui.proxySid = ""; ui.formFrom = ""; ui.ruleId = null; render(); setTimeout(() => document.getElementById("proxyQ")?.focus()); return;
    case "rejectStart": ui.rejectId = el.dataset.id; ui.noteOpen = el.dataset.id; render(); { const t = $app.querySelector(`textarea[data-comment="${el.dataset.id}"]`); t?.focus(); t?.closest(".actions")?.querySelector(".rej-confirm")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); } return;
    case "rejectCancel": ui.rejectId = null; render(); return;
    case "noteToggle": ui.noteOpen = ui.noteOpen === el.dataset.id ? null : el.dataset.id; render(); if (ui.noteOpen) $app.querySelector(`textarea[data-comment="${ui.noteOpen}"]`)?.focus(); return;
    case "moreToggle": { const open = ui.moreOpen === el.dataset.id || ui.rtOpen === el.dataset.id; ui.moreOpen = open ? null : el.dataset.id; if (open) ui.rtOpen = null; render(); return; }
    case "rtToggle": ui.rtOpen = ui.rtOpen === el.dataset.id ? null : el.dataset.id; render(); if (ui.rtOpen) document.querySelector(`.rt-search[data-rt="${ui.rtOpen}"]`)?.focus(); return;
    case "ruleDone": { const saved = commitP(); if (saved === "bad") return; ui.ruleOpen = null; render(); toast(saved ? "저장했습니다. 학생 화면에 바로 적용됩니다." : "바뀐 내용이 없습니다."); return; }
    case "pSave": { if (commitP() === "bad") return; render(); toast("신청 기간을 저장했습니다. 학생 화면에 바로 적용됩니다."); return; }
    case "pCancel": { if (!await confirmBox("저장하지 않은 변경을 모두 되돌릴까요?", "되돌리기")) return; ui.pDraft = null; ui.ruleOpen = null; render(); toast("변경을 취소했습니다."); return; }
    case "toggleRule": ui.ruleOpen = ui.ruleOpen === el.dataset.rid ? null : el.dataset.rid; render(); return;
    case "toggleBundle": if (e.target.closest("button[data-act='moveBundle']")) return; ui.bundleOpen = ui.bundleOpen === el.dataset.bid ? null : el.dataset.bid; render(); return;
    case "listTab": ui.listTab = el.dataset.k; render(); return;
    case "gatePick": ui.gatePick = el.dataset.gate; render(); return;
    case "gateSave": {
      const g = ui.gatePick || data.settings.studentGate || "open";
      const m = (document.getElementById("gateMsg")?.value || "").trim();
      if (g === "closed" && data.settings.studentGate !== "closed" && !await confirmBox("학생 페이지를 닫을까요? 이미 들어와 있는 학생도 바로 안내 문구만 보게 됩니다.", "닫기")) return;
      data.settings.studentGate = g; data.settings.gateMsg = m; ui.gatePick = null;
      toast(`학생 페이지를 '${GATE_UI[g][0]}'(으)로 저장했습니다.`); break;
    }
    case "featReset": if (!await confirmBox("모든 기능을 기본값(켜짐)으로 되돌릴까요?", "되돌리기")) return; data.settings.features = {}; toast("모든 기능을 기본값으로 되돌렸습니다."); break;
    case "limEdit": ui.limEdit = el.dataset.gid || null; render(); return;
    case "xAdd": case "xDel": {
      const r = editP().find((x) => x.id === el.dataset.pid).rules.find((x) => x.id === el.dataset.rid); const k = el.dataset.x, on = el.dataset.act === "xAdd";
      if (k === "limits") { r.limits = r.limits || { on: false, total: 0, groups: [] }; r.limits.on = on; }
      else if (k === "proxyOnly" || k === "sameTime" || k === "vswapSame") r[k] = on;
      else if (k === "videoMax") r.videoMax = on ? 4 : 0;
      else if (k === "videoScope") r.videoScope = on ? "all" : "course";
      else if (k === "listId" || k === "prereq") { if (!on) r[k] = ""; }
      else if (k === "except") { if (!on) r.except = []; }
      else if (k === "bans") { if (!on) r.bans = []; }
      if (on && ["listId", "prereq", "except", "bans"].includes(k)) ui.xOpen = `${r.id}:${k}`; else if (!on && ui.xOpen === `${r.id}:${k}`) ui.xOpen = null;
      render(); return;
    }
    case "addGroup": { const r = editP().find((x) => x.id === el.dataset.pid).rules.find((x) => x.id === el.dataset.rid); r.limits.groups.push({ id: "g-" + Date.now().toString(36), name: "새 그룹", bundles: [], max: 1 }); render(); return; }
    case "delGroup": { const r = editP().find((x) => x.id === el.dataset.pid).rules.find((x) => x.id === el.dataset.rid); r.limits.groups = r.limits.groups.filter((g) => g.id !== el.dataset.gid); render(); return; }
    case "toggleList": ui.listOpen = ui.listOpen === el.dataset.lid ? null : el.dataset.lid; render(); return;
    case "delList": {
      const l = listOf(el.dataset.lid);
      if (!await confirmBox(`'${l.name}' 명단을 삭제할까요? 이 명단을 쓰는 신청 종류는 '전체 학생'으로 바뀝니다.`, "삭제")) return;
      data.settings.lists = data.settings.lists.filter((x) => x !== l);
      data.settings.periods.forEach((p) => p.rules.forEach((r) => { if (r.listId === l.id) r.listId = ""; }));
      toast("명단을 삭제했습니다."); break;
    }
    case "pasteList": {
      const l = listOf(el.dataset.lid); const ids = pickIds(document.getElementById("paste-" + l.id).value);
      if (!ids.length) { toast("붙여넣은 내용에서 학번을 찾지 못했습니다.", "no"); return; }
      applyIds(l, ids, document.querySelector(`input[name="mode-${l.id}"]:checked`)?.value || "add"); return;
    }
    case "addOne": {
      const l = listOf(el.dataset.lid); const v = document.getElementById("lq-" + l.id).value.trim();
      const sid = (v.match(/\d{4,6}/) || [])[0] || Object.keys(data.students).find((k) => data.students[k].name === v);
      if (!sid || !data.students[sid]) { toast("학생을 찾지 못했습니다. 목록에서 골라주세요.", "no"); return; }
      applyIds(l, [sid], "add"); return;
    }
    case "delOne": { const l = listOf(el.dataset.lid); l.ids = l.ids.filter((x) => x !== el.dataset.sid); l.updatedAt = nowISO(); toast("명단에서 뺐습니다."); break; }
    case "addRule": { const p = editP().find((x) => x.id === el.dataset.pid); const nid = "r-" + Date.now().toString(36); ui.ruleOpen = nid; p.rules.push({ id: nid, kind: "teacher", bundles: [], approval: "homeroom", except: [], proxyOnly: false, sameTime: false, limits: { on: false, total: 0, groups: [] }, listId: "", videoScope: "course", prereq: "" }); render(); toast("규칙을 추가했습니다. 내용을 고른 뒤 '다 고쳤어요 (저장)'을 누르세요."); return; }
    case "delRule": { const p = editP().find((x) => x.id === el.dataset.pid); if (!await confirmBox("이 규칙을 삭제할까요? 저장을 눌러야 실제로 지워집니다. 이미 들어온 신청은 그대로 남습니다.", "삭제")) return; p.rules = p.rules.filter((x) => x.id !== el.dataset.rid); render(); return; }
    case "delPool": { const r = editP().find((x) => x.id === el.dataset.pid).rules.find((x) => x.id === el.dataset.rid); r.pool = (r.pool || []).filter((c) => c !== el.dataset.cid); render(); return; }
    case "delExcept": { const r = editP().find((x) => x.id === el.dataset.pid).rules.find((x) => x.id === el.dataset.rid); r.except = (r.except || []).filter((c) => c !== el.dataset.cid); render(); return; }
    case "copyPeriod": {
      const P2 = editP(); const p = P2.find((x) => x.id === el.dataset.pid);
      const np = JSON.parse(JSON.stringify(p)); np.id = "p-" + Date.now().toString(36); np.name = p.name + " (복사)"; np.force = "auto";
      np.rules.forEach((r, i) => { r.id = np.id + "-" + i; if (r.prereq === p.id) r.prereq = np.id; });
      P2.push(np); ui.periodOpen = [...(ui.periodOpen || []), np.id]; render(); toast("기간을 복사했습니다. 이름과 날짜를 바꾼 뒤 저장하세요."); return;
    }
    case "delPeriod": { const P2 = editP(); const p = P2.find((x) => x.id === el.dataset.pid); if (!await confirmBox(`${p.name} 기간을 삭제할까요? 저장을 눌러야 실제로 지워집니다. 이미 들어온 신청은 그대로 남습니다.`, "삭제")) return; ui.pDraft = P2.filter((x) => x !== p); render(); return; }
    case "moveBundle": {
      const l = data.settings.bundles, i = l.findIndex((x) => x.id === el.dataset.bid), j = i + +el.dataset.dir;
      if (j < 0 || j >= l.length) return;
      [l[i], l[j]] = [l[j], l[i]]; break;
    }
    case "delBan": delete data.settings.classMath[el.dataset.ban]; toast(`${el.dataset.ban}반을 삭제했습니다.`); break;
    case "moveStaff": {
      const l = data.settings.staff, i = +el.dataset.i, j = i + +el.dataset.dir;
      if (j < 0 || j >= l.length) return;
      [l[i], l[j]] = [l[j], l[i]]; break;
    }
    case "delStaff": {
      const n = data.settings.staff[+el.dataset.i];
      if (!await confirmBox(`${n} 님을 처리 담당자 명단에서 삭제할까요? 이미 처리한 이력은 그대로 남습니다.`, "삭제")) return;
      data.settings.staff.splice(+el.dataset.i, 1);
      if (data.currentStaff === n) data.currentStaff = "";
      toast(`${n} 님을 명단에서 삭제했습니다.`); break;
    }
    case "delPhrase": data.settings.phrases[el.dataset.kind].splice(+el.dataset.i, 1); toast("고정문구를 삭제했습니다."); break;
    case "cancel":
      if (!await confirmBox("이 신청을 취소할까요?", "신청 취소")) return;
      load(); { const fr = data.requests.find((x) => x.id === el.dataset.id); if (fr.status !== el.dataset.status) { await alertBox(processedMsg(fr)); render(); return; } }
      { const fr = data.requests.find((x) => x.id === el.dataset.id); const wasWait = fr.status === "waitlist"; fr.status = "cancelled"; fr.history.push({ at: nowISO(), role: "학생", name: data.students[fr.student].name, action: wasWait ? "대기 취소" : "취소" }); }
      toast("신청을 취소했습니다."); break;
    case "hold": {
      if (F("staffRequired") && !data.currentStaff) { await alertBox("처리 담당자를 먼저 선택하세요."); return; }
      if (!await confirmBox("이 신청을 보류하고 대기자 목록으로 옮길까요? 학생 화면에는 대기 순번이 표시됩니다.", "보류")) return;
      load();
      const rr = data.requests.find((x) => x.id === el.dataset.id);
      if (rr.status !== el.dataset.status) { await alertBox(processedMsg(rr)); render(); return; }
      const memo = ($app.querySelector(`textarea[data-memo="${rr.id}"]`)?.value || "").trim();
      rr.status = "waitlist"; rr.heldAt = nowISO(); rr.heldBy = staffName();
      rr.history.push({ at: rr.heldAt, role: "행정실", name: staffName(), action: "보류 (대기자 목록)", memo });
      ui.openId = null; toast(`대기자 목록으로 옮겼습니다. (${waitRank(rr)}번째)`); break;
    }
    case "retarget": {
      if (!isHR() && F("staffRequired") && !data.currentStaff) { await alertBox("처리 담당자를 먼저 선택하세요."); return; }
      const before = toLabel(r);
      if (!await confirmBox(`희망 수업을 바꿀까요?\n${before}\n→ ${label(el.dataset.to)}`, "바꾸기")) return;
      load();
      const rr = data.requests.find((x) => x.id === el.dataset.id);
      if (rr.status !== el.dataset.status) { await alertBox(processedMsg(rr)); render(); return; }
      const who = isHR() ? { role: HR_TYPE[HR[ui.role].type], name: HR[ui.role].name } : { role: "행정실", name: staffName() };
      rr.to = el.dataset.to; rr.toText = ""; rr.modeChange = ""; rr.wantVideo = false; rr.conflicts = findConflicts(rr.student, rr.from, rr.to);
      rr.history.push({ at: nowISO(), ...who, action: "희망 수업 변경", comment: `${before} → ${label(rr.to)}` });
      ui.rtOpen = null; toast("희망 수업을 바꿨습니다. 학생 화면에도 바뀐 수업으로 보입니다."); break;
    }
    case "decide": {
      const result = el.dataset.result;
      const comment = ($app.querySelector(`textarea[data-comment="${r.id}"]`)?.value || "").trim();
      const memo = ($app.querySelector(`textarea[data-memo="${r.id}"]`)?.value || "").trim();
      if (result === "rejected" && !comment && F("rejectComment")) { ui.noteOpen = el.dataset.id; render(); $app.querySelector(`textarea[data-comment="${el.dataset.id}"]`)?.focus(); toast("학생에게 보낼 의견을 먼저 적어 주세요.", "no"); return; }
      load();
      const cur = data.requests.find((x) => x.id === el.dataset.id);
      if (cur.status !== el.dataset.status) { await alertBox(processedMsg(cur)); render(); return; }
      let rr = cur; const at = nowISO();
      if (isHR()) {
        const name = HR[ui.role].name;
        rr.homeroomDecision = { at, name, result, comment, memo };
        rr.status = result === "approved" ? "pending_admin" : "rejected_homeroom";
        rr.history.push({ at, role: HR_TYPE[HR[ui.role].type], name, action: result === "approved" ? "승인" : "반려", comment, memo });
        ui.openId = null; ui.rejectId = null; toast(result === "approved" ? "승인했습니다. 행정실로 넘어갔습니다." : "반려했습니다. 학생 화면에 의견이 표시됩니다.");
      } else {
        if (F("staffRequired") && !data.currentStaff) {
          await alertBox("처리 담당자를 먼저 선택하세요. 화면 위쪽의 처리 담당자에서 이름을 고른 뒤 다시 눌러주세요.");
          const sel = document.getElementById("staff"); sel.scrollIntoView({ behavior: "smooth", block: "center" }); sel.focus();
          return;
        }
        if (result === "approved" && !rr.to) { await alertBox("학생이 희망 수업을 직접 입력한 신청입니다. '더보기 › 희망 수업 바꾸기'에서 실제 수업을 고른 뒤 승인해 주세요."); return; }
        if (result === "approved") {
          // 안전장치: 이 사이트의 승인은 DSA 데이터를 바꾸지 않음 → DSA 먼저 처리했는지 확답받기
          const st = data.students[rr.student];
          const mode = pickedMode(rr);
          const detail = `<div class="dsa-box"><p>이 사이트에서 승인해도 <b>DSA 데이터는 바뀌지 않습니다.</b> DSA에서 아래 변경을 먼저 처리한 뒤 승인하세요.</p>
            <dl><dt>학생</dt><dd>${esc(rr.student)} ${esc(st.name)} (${esc(st.ban)})</dd>${rr.modeChange ? `<dt>수업</dt><dd>${esc(label(rr.from))} <span class="muted">(그대로)</span></dd><dt>수강 방식</dt><dd><b>${isVideo(rr.student, rr.from) ? "영상" : "현장"} → ${esc(mode)}</b></dd></dl>`
              : `<dt>바꿀 수업</dt><dd>${esc(label(rr.from))}</dd><dt>희망 수업</dt><dd><b>${esc(label(rr.to))}</b></dd><dt>수강 방식</dt><dd>${esc(mode)}</dd></dl>`}
            ${courseStatus(rr.to) === "closed" && mode !== "영상" ? `<p class="dsa-warn">지금 마감 상태인 수업입니다. 자리가 확보되었는지 확인하세요.</p>` : ""}</div>`;
          if (!await dialog("DSA에서 먼저 처리했나요?", { okText: "승인", detail, check: F("dsaConfirm") ? "DSA에서 위 변경을 처리 완료했습니다." : "" })) return;
          // 확인 창이 떠 있는 동안 다른 창에서 바뀐 내용이 있을 수 있으므로 저장소에서 다시 읽고 최신 신청으로 다시 잡음
          load(); rr = data.requests.find((x) => x.id === el.dataset.id);
          if (!rr || rr.status !== el.dataset.status) { await alertBox(processedMsg(rr || cur)); render(); return; }
        }
        const name = staffName();
        if (result === "approved") applyApproval(rr, name, at, comment, memo, "승인");
        else {
          rr.adminDecision = { at, name, result, comment, memo };
          rr.status = "rejected_admin";
          rr.history.push({ at, role: "행정실", name, action: "반려", comment, memo });
        }
        ui.openId = null; ui.rejectId = null; toast(result === "approved" ? `${name} 이름으로 승인했습니다. (DSA 처리 확인)` : `${name} 이름으로 반려했습니다.`);
      }
      break;
    }
  }
  save(); render();
});

$app.addEventListener("change", async (e) => {
  const el = e.target;
  if (el.id === "proxyPick") { ui.proxySid = el.value; ui.ruleId = null; ui.formFrom = ""; render(); return; }
  if (el.id === "from") { ui.formFrom = el.value; ui.ruleId = null; repaintForm(); return; }
  if (el.id === "to") { updateLive(); return; }
  load();
  if (el.id === "staff") { data.currentStaff = el.value; try { sessionStorage.setItem(STORE_KEY + ":staff", el.value); } catch {} save(); renderChrome(); document.getElementById("staffPick").classList.toggle("missing", !el.value); if (el.value) toast(`처리 담당자를 ${el.value}(으)로 선택했습니다.`); return; }
  if (el.dataset.show) {
    const set = new Set(data.settings.hiddenCourses || []); el.checked ? set.delete(el.dataset.show) : set.add(el.dataset.show);
    data.settings.hiddenCourses = [...set]; save(); paintCls(); toast(`${label(el.dataset.show)}: 학생에게 ${el.checked ? "보입니다" : "숨겼습니다"}`); return;
  }
  if (el.dataset.clsb !== undefined) {
    const cid = el.dataset.clsb;
    data.settings.bundles.forEach((x) => { x.courses = x.courses.filter((c) => c !== cid); });
    const nb = data.settings.bundles.find((x) => x.id === el.value); if (nb) nb.courses.push(cid);
    save(); render(); toast(`${label(cid)}: ${nb ? `'${nb.name}' 묶음으로 옮겼습니다` : "묶음에서 뺐습니다"}`); return;
  }
  if (el.id === "clsB") { ui.clsB = el.value; paintCls(); return; }
  if (el.dataset.video) {
    data.settings.videoOk = data.settings.videoOk || {};
    if (el.checked) data.settings.videoOk[el.dataset.video] = true; else delete data.settings.videoOk[el.dataset.video];
    save(); if (document.getElementById("clsArea")) paintCls(); toast(`${label(el.dataset.video)}: 영상 수강 ${el.checked ? "허용" : "받지 않음"}`); return;
  }
  if (el.id === "stVideo") { ui.stVideo = el.checked; document.getElementById("stList").innerHTML = statusRows(ui.stQ || ""); return; }
  if (el.id === "stOnly") { ui.stOnly = el.checked; document.getElementById("stList").innerHTML = statusRows(ui.stQ || ""); return; }
  if (el.dataset.setSame) { data.settings.sameTimeMsg = el.value.trim(); save(); toast("안내 문구를 저장했습니다."); return; }
  if (el.dataset.setMsg) { data.settings.noBundleMsg = el.value.trim(); save(); toast("안내 문구를 저장했습니다."); return; }
  if (el.id === "hideOnly") { ui.hideOnly = el.checked; filterHide(); return; }
  if (el.dataset.hide !== undefined) {
    const set = new Set(data.settings.hiddenSubjects || []);
    el.checked ? set.add(el.dataset.hide) : set.delete(el.dataset.hide);
    data.settings.hiddenSubjects = [...set]; save(); render();
    toast(el.checked ? `${el.dataset.hide}을(를) 학생 화면에서 숨겼습니다.` : `${el.dataset.hide}을(를) 다시 보이게 했습니다.`); return;
  }
  if (el.dataset.cm !== undefined) {
    data.settings.classMath[el.dataset.cm] = el.value; save(); render();
    toast(el.value ? `${el.dataset.cm}반 수학담임을 ${HR[el.value].name} 선생님으로 저장했습니다.` : `${el.dataset.cm}반 수학담임을 미지정으로 바꿨습니다.`); return;
  }
  if (el.name === "crossProxy") { data.settings.crossProxy = el.value; save(); render(); toast("저장했습니다."); return; }
  if (el.dataset.setNotice) { data.settings.noticeMsg = el.value; save(); toast("신청 유의사항을 저장했습니다."); return; }
  if (el.dataset.setIntro) { data.settings.introMsg = el.value; save(); toast("상단 안내 문구를 저장했습니다."); return; }
  if (el.dataset.setClosed) { data.settings.closedMsg = el.value.trim(); save(); toast("안내 문구를 저장했습니다."); return; }
  if (el.dataset.pset) {
    const p = editP().find((x) => x.id === el.dataset.pid); const k = el.dataset.pset;
    if (k === "name" && !el.value.trim()) { el.value = p.name; return; }
    p[k] = k === "name" ? el.value.trim() : el.value;
    if (p.start > p.end) { toast("시작일이 종료일보다 늦습니다. 날짜를 확인하세요.", "no"); }
    render(); return;
  }
  if (el.dataset.feat) {
    data.settings.features = data.settings.features || {};
    data.settings.features[el.dataset.feat] = el.checked;
    const it = FEATURES.flatMap((g) => g.items).find((x) => x.key === el.dataset.feat);
    save(); render(); toast(`${it.label}: ${el.checked ? "켰습니다" : "껐습니다"}`); return;
  }
  if (el.dataset.lset) { // 개수 제한 그룹 편집
    const p = editP().find((x) => x.id === el.dataset.pid); const r = p.rules.find((x) => x.id === el.dataset.rid); const L = r.limits; const k = el.dataset.lset;
    if (k === "total") L.total = Math.max(0, parseInt(el.value || "0", 10) || 0);
    else {
      const g = L.groups.find((x) => x.id === el.dataset.gid);
      if (k === "name") g.name = el.value.trim() || g.name;
      if (k === "max") g.max = Math.max(1, parseInt(el.value || "1", 10) || 1);
      if (k === "bundle") { L.groups.forEach((x) => { x.bundles = x.bundles.filter((b) => b !== el.dataset.b); }); if (el.checked) g.bundles.push(el.dataset.b); }
    }
    render(); return;
  }
  if (el.dataset.listOn) {
    const l = listOf(el.dataset.listOn); l.enabled = el.checked; save(); render();
    toast(el.checked ? `'${l.name}' 명단을 켰습니다. 명단에 있는 학생만 신청할 수 있습니다.` : `'${l.name}' 명단을 껐습니다. 이 명단을 쓰는 규칙은 전체 학생에게 열립니다.`); return;
  }
  if (el.dataset.list) {
    const l = listOf(el.dataset.lid);
    if (el.dataset.list === "name") { l.name = el.value.trim() || l.name; save(); render(); toast("명단 이름을 저장했습니다."); return; }
    if (el.dataset.list === "file" && el.files[0]) {
      const mode = document.querySelector(`input[name="mode-${l.id}"]:checked`)?.value || "add";
      try { const ids = await readListFile(el.files[0]); if (!ids.length) { toast("파일에서 학번을 찾지 못했습니다. '학번' 열이 있는지 확인하세요.", "no"); return; } applyIds(l, ids, mode); }
      catch (err) { toast(err.message || "파일을 읽지 못했습니다.", "no"); }
      return;
    }
  }
  if (el.dataset.rset) {
    const p = editP().find((x) => x.id === el.dataset.pid); const r = p.rules.find((x) => x.id === el.dataset.rid); const k = el.dataset.rset;
    if (k === "bundle") { r.bundles = el.checked ? [...new Set([...r.bundles, el.dataset.b])] : r.bundles.filter((x) => x !== el.dataset.b); }
    else if (k === "ban") {
      const v = el.dataset.v; let b = new Set(r.bans || []);
      if (el.checked) { b.add(v); if (v.length === 1) b = new Set([...b].filter((x) => x.length === 1 || x.charAt(0) !== v)); } // 전체를 고르면 세부 반은 정리
      else b.delete(v);
      r.bans = [...b].sort();
    }
    else if (k === "addPool") { if (!el.value) return; r.pool = [...new Set([...(r.pool || []), el.value])]; }
    else if (k === "addExcept") { if (!el.value) return; r.except = [...new Set([...(r.except || []), el.value])]; }
    else if (k === "copyTo") {
      if (!el.value) return;
      const dest = editP().find((x) => x.id === el.value);
      const nr = JSON.parse(JSON.stringify(r)); nr.id = "r-" + Date.now().toString(36);
      dest.rules.push(nr); render(); toast(`'${dest.name}'에 복사했습니다. 저장을 눌러야 적용됩니다.`); return;
    }
    else if (k === "videoMax") { r.videoMax = Math.max(1, Math.min(20, +el.value || 4)); }
    else if (k === "limitsOn") { r.limits = r.limits || { on: false, total: 0, groups: [] }; r.limits.on = el.checked; }
    else if (["proxyOnly", "sameTime"].includes(k)) r[k] = el.checked;
    else r[k] = el.value;
    render(); return;
  }
  if (el.dataset.bset) {
    const b = data.settings.bundles.find((x) => x.id === el.dataset.bid);
    const k = el.dataset.bset;
    if (k === "name") { const v = el.value.trim(); if (!v) { el.value = b.name; return; } b.name = v; toast("묶음 이름을 저장했습니다."); }
    if (k === "numbered") { b.numbered = el.checked; toast(`${b.name}: ${b.numbered ? "선택1, 선택2로 나눠 보입니다" : "한 묶음으로 보입니다"}`); }
    if (k === "area") { b.area = el.value; toast(`${b.name} 묶음 영역: ${b.area}`); }
    if (k === "openTime") { b.sameTime = !el.checked; toast(`${b.name} 묶음: ${b.sameTime ? "같은 시간대 수업으로만 바꿀 수 있게 닫았습니다" : "다른 시간대 수업으로도 바꿀 수 있게 열었습니다"}.`); }
    if (k === "allow") { b.allow = el.checked; toast(`${b.name} 묶음: 변경 신청을 ${b.allow ? "받습니다" : "받지 않습니다"}.`); }
    if (k === "blockMsg") { b.blockMsg = el.value.trim(); toast(`${b.name} 묶음 안내 문구를 저장했습니다.`); }
    if (k === "need") { b.need = el.checked; toast(`${b.name} 묶음: 담임 승인 ${b.need ? "필요" : "생략"}으로 저장했습니다.`); }
    if (k === "route") { b.route = el.value; toast(`${b.name} 묶음: ${HR_TYPE[b.route]}에게 가도록 저장했습니다.`); }
    if (k === "add" && el.value) {
      data.settings.bundles.forEach((x) => { x.courses = x.courses.filter((c) => c !== el.value); });
      b.courses.push(el.value); toast(`${label(el.value)}을(를) ${b.name} 묶음에 넣었습니다.`);
    }
    save(); render();
  }
});

$app.addEventListener("submit", async (e) => {
  e.preventDefault();
  load();
  const f = e.target;
  if (f.dataset.form === "mine") {
    const v = f.querySelector("input").value.trim(); if (!v) return;
    const l = myPhrases(); l.push(v); setMyPhrases(l); ui.mineOpen = true; save(); render(); toast("고정문구를 추가했습니다."); return;
  }
  if (f.dataset.form === "math") {
    const names = splitNames(f.querySelector("input,textarea").value).filter((n) => !data.settings.mathTeachers.includes(n));
    if (!names.length) { toast("새로 추가할 이름이 없습니다. (이미 있거나 이름 형식이 아님)", "no"); return; }
    data.settings.mathTeachers.push(...names); syncMathHR(); save(); render(); toast(`수학담임 ${names.length}명을 추가했습니다: ${names.join(", ")}`); return;
  }
  if (f.dataset.form === "lnc") {
    const names = splitNames(f.querySelector("input,textarea").value).filter((n) => !data.settings.lncTeachers.includes(n));
    if (!names.length) { toast("새로 추가할 이름이 없습니다. (이미 있거나 이름 형식이 아님)", "no"); return; }
    data.settings.lncTeachers.push(...names); syncMathHR(); save(); render(); toast(`L&C담임 ${names.length}명을 추가했습니다: ${names.join(", ")}`); return;
  }
  if (f.dataset.form === "cmPaste") { // 반 → 수학담임 붙여넣기
    const lines = f.querySelector("textarea").value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let set = 0, added = []; const bad = [];
    lines.forEach((l) => {
      const m = l.match(/^([A-Za-z0-9]{1,3}(?:-[A-Za-z0-9]{1,4})?)\s*반?\s*[\t,:\s]\s*([가-힣A-Za-z]{2,10})$/);
      if (!m) { bad.push(l); return; }
      const ban = m[1].toUpperCase(), name = m[2];
      if (!data.settings.mathTeachers.includes(name)) { data.settings.mathTeachers.push(name); added.push(name); }
      data.settings.classMath[ban] = "m-" + name; set++;
    });
    syncMathHR(); save(); render();
    toast(`${set}개 반의 수학담임을 넣었습니다.${added.length ? ` 새 수학담임: ${added.join(", ")}` : ""}${bad.length ? ` 못 읽은 줄 ${bad.length}개` : ""}`, bad.length ? "no" : ""); return;
  }
  if (f.dataset.form === "ban") {
    const raw = f.querySelector("input").value.trim().toUpperCase().replace(/반$/, "");
    const v = raw.includes("-") ? raw : raw.charAt(0);
    if (!/^[A-Z]$|^[0-9A-Z]{1,3}-[0-9A-Z]{1,4}$/.test(v)) { toast("반 코드는 영문 한 글자(정규, 예: X) 또는 1-1W 형식(윈터)으로 입력하세요.", "no"); return; }
    if (v in data.settings.classMath) { toast("이미 있는 반입니다.", "no"); return; }
    data.settings.classMath[v] = ""; save(); render(); toast(`${v}반을 추가했습니다. 수학담임을 고르세요.`); return;
  }
  if (f.dataset.form === "acc") {
    const email = f.email.value.trim().toLowerCase(), name = f.name.value;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast("구글 계정(이메일) 형식을 확인하세요.", "no"); return; }
    data.settings.accounts = data.settings.accounts || [];
    const dup = data.settings.accounts.find((a) => a.email === email);
    if (dup) { toast(`이미 ${dup.name} 선생님에게 연결된 계정입니다.`, "no"); return; }
    data.settings.accounts.push({ email, name }); save(); render(); toast(`${name} 선생님 계정을 연결했습니다.`); return;
  }
  if (f.dataset.form === "staff") {
    const v = f.querySelector("input").value.trim(); if (!v) return;
    if (data.settings.staff.includes(v)) { toast("이미 명단에 있는 이름입니다.", "no"); return; }
    data.settings.staff.push(v); save(); render(); toast(`${v} 님을 처리 담당자로 추가했습니다.`); return;
  }
  if (f.dataset.form === "list") {
    const v = f.querySelector("input").value.trim(); if (!v) return;
    const id = "l-" + Date.now().toString(36);
    data.settings.lists = data.settings.lists || []; data.settings.lists.push({ id, name: v, note: "", ids: [], updatedAt: nowISO() });
    ui.listOpen = id; save(); render(); toast(`'${v}' 명단을 만들었습니다. 파일을 올리거나 학번을 붙여넣으세요.`); return;
  }
  if (f.dataset.form === "period") {
    const v = f.querySelector("input").value.trim(); if (!v) return;
    const t = todayStr();
    const nid = "p-" + Date.now().toString(36);
    editP().push({ id: nid, name: v, start: t, end: t, force: "auto", rules: [] });
    ui.periodOpen = [...(ui.periodOpen || []), nid]; render(); toast(`${v} 기간을 추가했습니다. 날짜와 규칙을 정한 뒤 저장하세요.`); return;
  }
  if (f.dataset.form === "newBundle") {
    const v0 = f.querySelector("input").value.trim();
    if (v0) { data.settings.bundles.push({ id: "b-new" + (data.bundleSeq++), name: v0, route: "lnc", area: "기타", courses: [] }); save(); render(); toast(`${v0} 묶음을 만들었습니다. 수업을 추가하세요.`); }
    return;
  }
  if (f.dataset.form === "newBundleOld") {
    const v = f.querySelector("input").value.trim(); if (!v) return;
    data.settings.bundles.push({ id: "b-new" + (data.bundleSeq++), name: v, need: true, route: "lnc", courses: [] });
    save(); render(); toast(`${v} 묶음을 만들었습니다. 수업을 추가하세요.`); return;
  }
  if (f.dataset.form === "phrase") {
    const v = f.querySelector("input").value.trim(); if (!v) return;
    data.settings.phrases[f.dataset.kind].push(v); save(); render(); toast("고정문구를 추가했습니다."); return;
  }
  const sid = formSid(), proxy = ui.role !== "student", rule = curRule();
  if (!sid || !rule) { toast("신청할 수 있는 기간이 아닙니다.", "no"); return; }
  const from = document.getElementById("from").value;
  const picked = rule.kind === "teacher" || rule.kind === "vswap" ? document.getElementById("to").value : "";
  const reason = document.getElementById("reason").value.trim();
  if (!from) { toast("수업을 고르세요.", "no"); return; }
  if ((rule.kind === "teacher" || rule.kind === "vswap") && !picked) { toast("희망 수업을 고르세요.", "no"); return; }
  if (!reason) { toast("신청 사유를 적어주세요.", "no"); return; }
  load(); // 다른 화면에서 바뀐 내용 반영
  const live = findRule(rule.id);
  if (!live || !periodState(live.period).on) { toast("신청 기간이 끝났습니다.", "no"); render(); return; }
  const chk = fromCheck(sid, live, from);
  if (!chk || !chk.ok) { toast(chk ? chk.why : "이 신청 종류로 고를 수 없는 수업입니다.", "no"); return; }
  const isOther = picked === "__other";
  const toText = isOther ? (document.getElementById("toText").value || "").trim() : "";
  if (isOther && !F("otherInput")) { toast("희망 수업을 목록에서 골라주세요.", "no"); return; }
  if (isOther && !toText) { toast("희망 수업을 직접 적어주세요.", "no"); return; }
  const b = bundleOf(from) || bundleOf(picked) || { id: "", name: data.courses[from]?.subject || "영상", route: "lnc", courses: [] };
  const to = live.kind === "teacher" || live.kind === "vswap" ? (isOther ? "" : picked) : from;
  if (live.kind === "vswap" && (!vswapTargets(sid, live, from).includes(to) || data.students[sid].courses.includes(to))) { toast("새로 들을 수업을 다시 골라주세요.", "no"); return; }
  if (live.kind === "teacher" && !isOther && (!b.courses.includes(to) || takesSubject(sid, to, from) || (live.sameTime && !sameSlots(from, to)))) { toast("희망 수업을 다시 골라주세요.", "no"); return; }
  const modeChange = live.kind === "video" ? "영상" : live.kind === "study" ? "자습" : "";
  const wantVideo0 = live.kind === "teacher" && !isOther && F("videoWish") && videoOk(to) && document.querySelector('input[name="wantMode"]:checked')?.value === "video";
  if (wantVideo0 && videoCap(sid) && videoCount(sid) - (isVideo(sid, from) ? 1 : 0) >= videoCap(sid)) { toast(`영상 수업은 최대 ${videoCap(sid)}개까지라 영상으로 신청할 수 없습니다. 강의실 수업으로 골라 주세요.`, "no"); return; }
  const wantVideo = live.kind === "video" || live.kind === "vswap" || (live.kind === "teacher" && !isOther && F("videoWish") && videoOk(to) && document.querySelector('input[name="wantMode"]:checked')?.value === "video");
  const st = data.students[sid];
  const at = nowISO(); let id = newReqId();
  const need = needHomeroom(live, from, to);
  const hr = homeroomFor(sid, b.route);
  const noHomeroom = need && !hr;
  const who = proxy ? (isHR() ? { role: HR_TYPE[HR[ui.role].type], name: HR[ui.role].name, hr: ui.role } : { role: "행정실", name: data.currentStaff || "행정실" }) : null;
  const cross = proxy && isHR() && need && hr && hr !== ui.role; // 다른 담임 과목을 접수
  const crossMode = data.settings.crossProxy || "ask";
  const selfApprove = proxy && need && isHR() && (ui.role === hr || (cross && crossMode === "self")); // 담당 담임(또는 설정상 접수 담임) 승인으로 처리
  const adminProxy = proxy && !isHR();
  if (adminProxy) {
    if (F("staffRequired") && !data.currentStaff) { await alertBox("처리 담당자를 먼저 선택하세요."); return; }
    const mode = modeChange === "자습" ? "자습" : modeChange === "영상" || wantVideo ? "영상" : courseStatus(to) === "live" ? "라이브" : "현장";
    if (isOther) { await alertBox("행정실 직접 등록은 바로 승인되므로 희망 수업을 목록에서 골라주세요."); return; }
    const detail = `<div class="dsa-box"><p>행정실 직접 등록은 <b>신청과 최종 승인을 함께 처리</b>하고 학생에게 결과로 통보됩니다. 이 사이트에서 승인해도 <b>DSA 데이터는 바뀌지 않습니다.</b> DSA에서 먼저 처리하세요.</p>
      <dl><dt>학생</dt><dd>${esc(sid)} ${esc(st.name)} (${esc(st.ban)})</dd>${modeChange ? `<dt>수업</dt><dd>${esc(label(from))} <span class="muted">(그대로)</span></dd><dt>처리</dt><dd><b>${modeChange === "자습" ? "자습 전환" : "현장 → 영상"}</b></dd>` : `<dt>바꿀 수업</dt><dd>${esc(label(from))}</dd><dt>희망 수업</dt><dd><b>${esc(label(to))}</b></dd><dt>수강 방식</dt><dd>${esc(mode)}</dd>`}</dl>
      ${!modeChange && courseStatus(to) === "closed" && !wantVideo ? `<p class="dsa-warn">지금 마감 상태인 수업입니다. 자리가 확보되었는지 확인하세요.</p>` : ""}</div>`;
    if (!await dialog("DSA에서 먼저 처리했나요?", { okText: "등록하고 승인", detail, check: F("dsaConfirm") ? "DSA에서 위 변경을 처리 완료했습니다." : "" })) return;
    load(); // 확인 창 동안 다른 창에서 바뀐 내용 반영
    if (data.requests.some((q) => q.student === sid && q.from === from && ACTIVE.includes(q.status))) { await alertBox("그 사이에 이 수업으로 다른 신청이 등록되었습니다. 목록을 확인해 주세요."); render(); return; }
    id = newReqId();
  }
  const req = { id, student: sid, from, to, toText, toStatus: isOther ? "" : courseStatus(to), wantVideo, videoOnly: live.kind === "vswap", modeChange, kind: live.kind, ruleId: live.id, periodId: live.period.id, periodName: live.period.name,
    subject: b.name, bundleId: b.id, homeroom: hr, skipped: !need || noHomeroom, noHomeroom, proxyBy: who,
    conflicts: isOther || wantVideo || modeChange ? [] : findConflicts(sid, from, to), reason,
    status: need && !noHomeroom && !selfApprove ? "pending_homeroom" : "pending_admin", createdAt: at,
    history: [{ at, role: who ? who.role : "학생", name: who ? who.name : st.name, action: `${who ? "직접 등록" : "신청"} (${live.period.name}, ${KIND_LABEL[live.kind]}${wantVideo && live.kind === "teacher" ? ", 영상 희망" : ""}${!isOther && !modeChange && courseStatus(to) === "closed" && !wantVideo ? ", 대기 신청" : ""})` }] };
  if (selfApprove) req.homeroomDecision = { at, name: HR[ui.role].name, result: "approved", comment: "", memo: cross ? "다른 담임 과목, 등록한 담임 승인으로 처리" : "담임이 직접 등록" };
  if (cross && crossMode === "ask") req.history.push({ at, role: "시스템", name: "", action: `${hrLabel(hr)} 선생님께 승인 요청 (${HR_TYPE[HR[ui.role].type]} ${HR[ui.role].name} 직접 등록)` });
  if (adminProxy) { // 행정실 접수: 신청과 최종 승인을 함께
    req.skipped = true; req.status = "pending_admin";
    data.requests.push(req);
    applyApproval(req, staffName(), at, "", "", "행정실 직접 등록, 승인");
    ui.formFrom = ""; ui.ruleId = null;
    ui.flash = id; save(); render();
    toast(`${st.name} 학생 신청을 직접 등록하고 승인했습니다. 학생에게 결과로 통보됩니다.`);
    return;
  }
  if (!need) req.history.push({ at, role: "시스템", name: "", action: `담임 승인 생략 (${live.period.name} 규칙)` });
  if (noHomeroom) req.history.push({ at, role: "시스템", name: "", action: `담임 미지정 (${st.ban}반), 행정실로 바로 넘어감` });
  data.requests.push(req);
  ui.formFrom = ""; ui.ruleId = null;
  ui.flash = id; save(); render();
  toast(proxy ? (cross && crossMode === "ask" ? `${hrLabel(hr)} 선생님께 승인 요청을 보냈습니다. (${st.name} 학생)` : `${st.name} 학생 신청을 직접 등록했습니다.`) : req.status === "pending_homeroom" ? `신청했습니다. ${hrLabel(hr)} 선생님이 먼저 확인합니다.` : "신청했습니다. 행정실에서 확인합니다.");
});

$app.addEventListener("toggle", (e) => { if (e.target.id === "mine") ui.mineOpen = e.target.open; const k = e.target.dataset?.rtOpen; if (k) ui.rtOpen = e.target.open ? k : (ui.rtOpen === k ? null : ui.rtOpen); }, true);
$app.addEventListener("input", (e) => {
  if (e.target.id === "hideQ") { ui.hideQ = e.target.value; filterHide(); return; }
  if (e.target.id === "proxyQ") { document.getElementById("proxyPick").innerHTML = proxyOptions(e.target.value); return; }
  if (e.target.id === "clsQ") { ui.clsQ = e.target.value; paintCls(); return; }
  if (e.target.id === "stSearch") { ui.stQ = e.target.value; document.getElementById("stList").innerHTML = statusRows(ui.stQ || ""); return; }
  if (e.target.classList.contains("rt-search")) { const r = data.requests.find((x) => x.id === e.target.dataset.rt); document.getElementById("rt-" + r.id).innerHTML = retargetList(r, e.target.value); icons(); return; }
  if (e.target.id === "mySearch") { ui.mySearch = e.target.value; paintMine(); return; }
  if (e.target.name === "wantMode") { updateLive(); return; }
  if (e.target.id === "reason") document.getElementById("cnt").textContent = `${e.target.value.length} / 500`;
  if (e.target.id === "search") { // 입력칸은 그대로 두고 표만 갱신 (한글 조합 유지)
    ui.search = e.target.value;
    document.getElementById("listArea").innerHTML = listBodyHTML(listScope(), isHR() ? "homeroom" : "admin"); icons();
  }
});

appReady = true; refreshConflicts();
render();
return { render, reload() { load(); render(); }, ui };

}
