// 과목 변경 — Firestore 저장소 (전용 프로젝트 quetta-subject-change)
//  화면 엔진(engine.js)은 예전처럼 data 한 덩어리를 읽고 쓰고, 이 파일이 Firestore 문서로 나눠 저장함
//   · sc_config/public  { json, updatedAt, updatedBy }  학생도 읽음: 수업·묶음·신청 기간·안내 문구·기능
//   · sc_config/shared  { json, updatedAt, updatedBy }  직원(담임 포함): 담임 명단·반별 수학담임·대상 명단·기본 고정문구·상대 담임 처리 방식
//   · sc_config/private { json, classMath, updatedAt, updatedBy }  행정실만: 처리 담당자 이름·계정 목록·행정실 고정문구
//        classMath 는 Apps Script(가져오기)가 반별 수학담임을 읽는 칸이라 json 밖에도 따로 둠
//        (v1 은 shared 내용도 private 에 있었음 → 읽을 때 함께 읽고, 행정실이 처음 저장할 때 나눠 씀)
//   · sc_phrases/{이메일} { json }  담임 개인 고정문구
//   · sc_config/routes  { periods: { <신청 규칙 ID>: { start, end, kinds: { <종류>: { need, except, sids?, bans? } } } } }
//        보안 규칙이 학생 신청의 기간·담임 승인 생략 가능 여부를 확인할 때 읽음 (설정 저장 때마다 다시 만듦)
//   · sc_students/{학번} (Apps Script 가 넣음) → 시간표 칸을 수업 목록과 맞춰 화면용 students 로 바꿈
//   · sc_requests/{id}  신청 한 건 — 학생이 자기 것을 읽으므로 행정실 담당자 이름·내부 메모는 빼고 저장
//        { student, homeroom, byHr?, status, kind, rule, period, from, to, createdAt, rev, updatedAt, updatedBy, pub(JSON) }
//   · sc_memos/{id}     같은 신청의 직원용 부분 { json, rev, homeroom, byHr? } — 담당자 이름, 내부 메모, 전체 이력
//  담임(role: "homeroom")은 자기 담임 표시(hrIds)의 학생·신청·메모만 읽고, 신청과 개인 고정문구만 저장
//  학생(role: "student")은 공개 설정·자기 학생 문서·자기 신청만 읽고, 자기 신청만 저장(메모는 안 씀)
//   · 학생 화면에 필요한 담임 이름·반별 수학담임·대상 명단 여부는 자기 학생 문서(hrMath·hrLnc·lists)로 채움
//   · 대상 명단: 공개 설정에는 명단 이름·켜짐만(listsMeta), 누가 들어 있는지는 각 학생 문서의 lists 에만
//        처리(승인·반려·보류)는 트랜잭션: 화면이 본 rev 와 서버 rev 가 다르면 저장하지 않고 '이미 처리됨' 안내
//  Firestore 는 배열 안 배열(수업 시간 [["월",1],…])을 못 담아서 public·private 본문은 JSON 문자열로 저장
import {
  doc, getDoc, collection, onSnapshot, getDocs, writeBatch, serverTimestamp, Timestamp, runTransaction, query, where,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { buildIndex, matchSlots } from "./matcher.js";

export const PUBLIC_KEYS = ["bundles", "periods", "hiddenCourses", "courseStatus", "videoOk", "features",
  "introMsg", "noticeMsg", "closedMsg", "noBundleMsg", "sameTimeMsg", "studentGate", "gateMsg"];
// 학생 페이지 스위치(v7): open 열기 / view 보기만 / closed 닫기 — public 문서 맨 위 gate 칸에도 써서 보안 규칙이 읽음
export const GATES = ["open", "view", "closed"];
export const SHARED_KEYS = ["phrases", "lists", "classMath", "mathTeachers", "lncTeachers", "crossProxy", "hiddenSubjects"];
export const PRIVATE_KEYS = ["staff", "accounts"];
// 반별 수학담임 → 그 반 학생의 hrMath (Apps Script v5 와 같은 계산: 반 전체 → 반 글자, 'm-' 붙임)
// 반 묶음 기준: 정규 O3 → O, 윈터 1-1W → 1-1W (반 이름에 '-'가 있으면 전체) — 화면·Apps Script 와 같은 규칙
export const classKey = (cls) => { cls = String(cls || ""); return cls.includes("-") ? cls : cls.charAt(0); };
export function mathFor(cls, classMath) {
  const v = (classMath || {})[cls] || (classMath || {})[classKey(cls)] || "";
  return v && !v.startsWith("m-") ? "m-" + v : v;
}

export function emptyData(defaults = {}) {
  return {
    courses: {}, students: {}, requests: [], seq: 1, bundleSeq: 1, currentStaff: "", myPhrases: {},
    settings: {
      bundles: [], periods: [], lists: [], staff: [], accounts: [], hiddenCourses: [], hiddenSubjects: [],
      courseStatus: {}, videoOk: {}, classMath: {}, mathTeachers: [], lncTeachers: [], crossProxy: "ask",
      phrases: defaults.phrases || { homeroom: [], admin: [] },
      introMsg: defaults.introMsg || "", noticeMsg: defaults.noticeMsg || "", closedMsg: defaults.closedMsg || "",
    },
  };
}

// 공개 설정에 넣는 대상 명단 정보: 이름·켜짐만 (학번 목록은 빼고)
const listsMeta = (lists) => (lists || []).map((l) => ({ id: l.id, name: l.name, enabled: l.enabled !== false }));
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const FAR_PAST = new Date("2000-01-01T00:00:00+09:00");
const FAR_FUTURE = new Date("2100-01-01T00:00:00+09:00");

// 신청 규칙 → 보안 규칙용 승인 경로 요약 (학생이 직접 신청할 수 있는 규칙만)
//  · 수동으로 닫힌 기간은 넣지 않음, 수동으로 열린 기간은 늘 열림
//  · 직접 등록 전용 규칙(proxyOnly)은 넣지 않음 → 학생은 그 규칙으로 신청 못 함
//  · 대상 명단(켜져 있을 때)·대상 반이 있는 규칙은 그 학생만
export function computeRoutes(settings, toTime = (d) => d) {
  const out = {};
  const lists = settings.lists || [];
  for (const p of settings.periods || []) {
    if (p.force === "closed") continue;
    const open = p.force === "open";
    const start = open ? FAR_PAST : new Date(`${p.start}T00:00:00+09:00`);
    const end = open ? FAR_FUTURE : new Date(`${p.end}T23:59:59.999+09:00`);
    if (isNaN(start) || isNaN(end) || start > end) continue;
    for (const r of p.rules || []) {
      if (r.proxyOnly || !r.id || !r.kind) continue;
      const k = { need: r.approval === "homeroom", except: [...(r.except || [])] };
      if (r.listId) {
        const L = lists.find((l) => l.id === r.listId);
        if (L && L.enabled !== false) k.sids = (L.ids || []).map(String);
      }
      if ((r.bans || []).length) k.bans = [...r.bans];
      out[r.id] = { start: toTime(start), end: toTime(end), kinds: { [r.kind]: k } };
    }
  }
  return out;
}

// ── 신청: 학생에게 보일 부분 / 직원만 볼 부분 나누기 ──
const TOP = ["student", "homeroom", "status", "kind", "from", "to"];
const STAFF_ROLES = ["행정실"];
const tsToISO = (v) => (v && typeof v.toDate === "function" ? v.toDate().toISOString() : v || "");
export function splitRequest(r) {
  const top = Object.fromEntries(TOP.map((k) => [k, r[k] ?? ""]));
  top.rule = r.ruleId || ""; top.period = r.periodId || "";
  if (r.proxyBy?.hr) top.byHr = r.proxyBy.hr;   // 담임이 직접 등록한 신청: 등록한 담임 표시
  const priv = {};
  for (const k of ["heldBy", "history", "adminDecision", "homeroomDecision", "proxyBy"]) if (r[k] !== undefined) priv[k] = r[k];
  const pub = {};
  for (const [k, v] of Object.entries(r)) {
    if (TOP.includes(k) || k.startsWith("_") || ["id", "ruleId", "periodId", "createdAt", "heldBy", "byHr"].includes(k)) continue;
    pub[k] = v;
  }
  // 학생용: 행정실 담당자 이름·내부 메모를 지움
  if (pub.history) pub.history = pub.history.map((h) => ({ at: h.at, role: h.role, name: STAFF_ROLES.includes(h.role) ? "" : h.name, action: h.action, comment: h.comment || "" }));
  if (pub.adminDecision) pub.adminDecision = { at: pub.adminDecision.at, result: pub.adminDecision.result, comment: pub.adminDecision.comment || "" };
  if (pub.homeroomDecision) { const { memo, ...rest } = pub.homeroomDecision; pub.homeroomDecision = rest; }
  if (pub.proxyBy && STAFF_ROLES.includes(pub.proxyBy.role)) pub.proxyBy = { role: pub.proxyBy.role, name: "" };
  return { top, pub, priv };
}
export function mergeRequest(id, top, pubJson, privJson) {
  let pub = {}, priv = {};
  try { pub = JSON.parse(pubJson || "{}"); } catch {}
  try { priv = JSON.parse(privJson || "{}"); } catch {}
  // 학생이 취소하면 메모는 그대로라 이력이 한 줄 짧을 수 있음 → 같은 시각의 줄만 직원용(이름·메모 있는) 것으로 바꿔 끼움
  const merged = { ...priv };
  if (Array.isArray(pub.history)) {
    const ph = priv.history || [];
    merged.history = pub.history.map((h, i) => (ph[i] && ph[i].at === h.at && ph[i].action === h.action ? ph[i] : h));
  }
  for (const k of ["adminDecision", "homeroomDecision"]) {
    if (pub[k] && !(priv[k] && priv[k].at === pub[k].at)) merged[k] = pub[k];
    if (!pub[k] && priv[k]) delete merged[k];   // 결정이 없어진 경우(되돌림)
  }
  return { id, ...pub, ...Object.fromEntries(TOP.map((k) => [k, top[k] ?? ""])), ruleId: top.rule || "", periodId: top.period || "",
    createdAt: tsToISO(top.createdAt), ...merged };
}
// 행정실이 승인했지만 아직 시간표 시트(가져오기)에 반영되지 않은 변경을 학생 수강 목록에 덧씌움
// 승인한 변경을 학생 시간표에 덧씌움 — 시각이 아니라 '가져온 데이터에 실제로 들어갔는지'로 판단
//  · sheetReflectedAt 이 있는 신청: 예전에 시트 반영을 확인함 → 덧씌우지 않음 (나중에 DSA에서 되돌린 경우 보호)
//  · 가져온 데이터에 이미 바뀐 수업이 있음(또는 바꾸기 전 수업이 없음): 반영 완료 → 덧씌우지 않고 reflected 로 돌려줌
//  · 아직 바꾸기 전 수업이 그대로: 덧씌우고 _sheetPending 표시 (행정실 화면에 '시간표 시트 반영 전')
export function overlayApproved(students, requests) {
  const base = Object.fromEntries(Object.entries(students).map(([sid, s]) => [sid, { courses: [...(s.courses || [])], video: [...(s.video || [])] }]));
  const reflected = [];
  for (const r of requests) {
    delete r._sheetPending;
    if (r.status !== "approved" || !r.adminDecision?.at || r.sheetReflectedAt) continue;
    const st = students[r.student], b = base[r.student]; if (!st || !b) continue;
    const hasFrom = !!r.from && b.courses.includes(r.from);
    const done = r.assignedMode === "자습" ? !hasFrom
      : r.assignedMode === "영상" ? (!r.to || (b.courses.includes(r.to) && b.video.includes(r.to))) && (r.from === r.to || !hasFrom)
      : !r.to ? !hasFrom : (b.courses.includes(r.to) && (r.from === r.to || !hasFrom) && (r.from !== r.to || !b.video.includes(r.to)));
    if (done || !hasFrom) { reflected.push(r.id); continue; }
    r._sheetPending = true;
    st.video = (st.video || []).filter((x) => x !== r.from && x !== r.to);
    if (r.assignedMode === "자습") st.courses = st.courses.filter((id) => id !== r.from);
    else {
      if (r.assignedMode === "영상") st.video.push(r.to);
      if (r.to) st.courses = st.courses.includes(r.to) ? st.courses.filter((id) => id !== r.from) : st.courses.map((id) => (id === r.from ? r.to : id));
    }
  }
  return reflected;
}

// sc_students 문서 → 화면용 학생 (퇴소 표시된 학생은 뺌)
export function deriveStudents(raw, courses) {
  const idx = buildIndex(courses);
  const out = {};
  let unmatched = 0;
  for (const [sid, s] of Object.entries(raw)) {
    if (s.inactive) continue;
    const m = matchSlots(s.slots || [], idx);
    unmatched += m.unmatched.length;
    out[sid] = { name: s.name || "", ban: s.cls || "", lnc: s.hrLnc || "", courses: m.courses, video: m.video };
  }
  return { students: out, unmatched };
}

export function createStore(db, { defaults, who, onError, onRemoteChange, onConflict, withRequests = false,
  role = "admin", hrIds = [], sid = "" } = {}) {
  const admin = role === "admin", student = role === "student";
  const st = { pub: null, shared: null, priv: null, phr: null, sharedExists: false, routesJson: null, raw: {}, studentsAt: null,
    derived: null, derivedKey: "", reqParts: {}, memoParts: {}, reqs: {}, memos: {} };
  const written = { pub: "", shared: "", priv: "", phr: "" };
  const unsubs = [];
  let resolveReady, rejectReady, settled = false;
  const ready = new Promise((r, j) => { resolveReady = r; rejectReady = j; });
  const seen = { pub: false, shared: student, priv: !admin, phr: admin || student, reqs: !withRequests, memos: !withRequests || student };
  const maybeReady = () => { if (!settled && Object.values(seen).every(Boolean)) { settled = true; resolveReady(); } };
  const parse = (snap) => { try { return snap.exists() && snap.data().json ? JSON.parse(snap.data().json) : {}; } catch { return {}; } };
  // 읽기가 거부되면: 처음 불러오는 중이면 ready 를 실패로 끝냄(화면이 '불러오는 중'에 멈추지 않게), 그 뒤면 오류 안내
  const err = (what) => (e) => {
    const x = Object.assign(new Error(`${what}을(를) 읽지 못했습니다 (${e.code || e.message})`), { code: e.code });
    if (!settled) { settled = true; rejectReady(x); } else onError?.(x);
  };
  const watchDoc = (ref, key, label) => unsubs.push(onSnapshot(ref, (s) => {
    const v = parse(s); const changed = seen[key] && JSON.stringify(v) !== written[key];
    st[key] = v; if (key === "shared") st.sharedExists = s.exists();
    seen[key] = true; maybeReady(); if (changed) onRemoteChange?.(key);
  }, err(label)));

  watchDoc(doc(db, "sc_config", "public"), "pub", "공개 설정");
  if (!student) watchDoc(doc(db, "sc_config", "shared"), "shared", "담임용 설정");
  if (admin) watchDoc(doc(db, "sc_config", "private"), "priv", "행정실 설정");
  else if (!student) watchDoc(doc(db, "sc_phrases", who), "phr", "내 고정문구");

  // 신청·메모: 행정실은 전체, 담임은 자기 담임 표시(승인할 것)와 자기가 직접 등록한 것, 학생은 자기 신청(메모 없음)
  const scopes = admin ? [null] : student ? [["student", [sid]]] : [["homeroom", hrIds], ["byHr", hrIds]];
  const q = (col, sc) => (sc ? query(collection(db, col), where(sc[0], "in", sc[1])) : collection(db, col));
  if (withRequests) {
    const reqSeen = new Set(), memoSeen = new Set();
    scopes.forEach((sc, n) => {
      unsubs.push(onSnapshot(q("sc_requests", sc), (snap) => {
        const changed = reqSeen.size === scopes.length && snap.docChanges().some((c) => {
          const mine = st.reqs[c.doc.id]; return !mine || (c.doc.data().rev || 0) !== mine.rev;
        });
        // 방금 저장해 서버 시각이 아직 안 온 칸(createdAt 등)은 이 기기 시각으로 잠깐 채움 (안 하면 날짜가 NaN 으로 보임)
        st.reqParts[n] = Object.fromEntries(snap.docs.map((d) => { const v = d.data({ serverTimestamps: "estimate" }); return [d.id, { top: v, rev: v.rev || 0 }]; }));
        st.reqs = Object.assign({}, ...Object.values(st.reqParts));
        reqSeen.add(n); if (reqSeen.size === scopes.length) { seen.reqs = true; maybeReady(); }
        if (changed) onRemoteChange?.("requests");
      }, err("신청 목록")));
      if (!student) unsubs.push(onSnapshot(q("sc_memos", sc), (snap) => {
        st.memoParts[n] = Object.fromEntries(snap.docs.map((d) => [d.id, d.data().json || "{}"]));
        st.memos = Object.assign({}, ...Object.values(st.memoParts));
        memoSeen.add(n); if (memoSeen.size === scopes.length) { seen.memos = true; maybeReady(); }
      }, err("직원 메모")));
    });
  }

  const requestList = () => Object.entries(st.reqs)
    .map(([id, r]) => ({ ...mergeRequest(id, r.top, r.top.pub, st.memos[id]), _rev: r.rev }))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));

  // 학생: 행정실은 전체, 담임은 자기 반(수학담임·L&C담임)
  async function loadStudents() {
    if (student) {
      const d = await getDoc(doc(db, "sc_students", sid));
      st.raw = d.exists() ? { [sid]: d.data() } : {};
      st.studentsAt = new Date(); st.derivedKey = "";
      return;
    }
    const snaps = admin ? [await getDocs(collection(db, "sc_students"))]
      : await Promise.all([getDocs(q("sc_students", ["hrMath", hrIds])), getDocs(q("sc_students", ["hrLnc", hrIds]))]);
    st.raw = Object.fromEntries(snaps.flatMap((sn) => sn.docs.map((d) => [d.id, d.data()])));
    st.studentsAt = new Date();
    st.derivedKey = "";
  }

  function students(courses) {
    const key = JSON.stringify(courses) + "|" + (st.studentsAt?.getTime() || 0);
    if (key !== st.derivedKey) { st.derived = deriveStudents(st.raw, courses); st.derivedKey = key; }
    return st.derived;
  }

  const clone = (v) => JSON.parse(JSON.stringify(v || {}));
  function gateInfo() {
    const s = (st.pub || {}).settings || {};
    return { gate: GATES.includes(s.studentGate) ? s.studentGate : "open", msg: s.gateMsg || "" };
  }
  function getData() {
    const base = emptyData(defaults);
    const pub = st.pub || {}, shared = st.shared || {}, priv = st.priv || {};
    const data = {
      ...base,
      courses: clone(pub.courses),
      bundleSeq: pub.bundleSeq || 1,
      myPhrases: admin ? clone(priv.myPhrases) : clone(st.phr),
      // 예전(v1) private 에 있던 담임용 설정도 읽고, shared 가 있으면 shared 가 우선
      settings: { ...base.settings, ...clone(pub.settings), ...clone(priv.settings), ...clone(shared.settings) },
    };
    if (student) {
      // 학생: 자기 학생 문서로 담임 이름·반별 수학담임·대상 명단 여부를 채움 (다른 학생 정보는 없음)
      const me = st.raw[sid] || {};
      const hm = me.hrMath || "", hl = me.hrLnc || "";
      data.settings.mathTeachers = hm ? [hm.slice(2)] : [];
      data.settings.lncTeachers = hl ? [hl.slice(2)] : [];
      data.settings.classMath = hm && me.cls ? { [classKey(me.cls)]: hm } : {};
      data.settings.lists = (pub.settings?.listsMeta || []).map((m) => ({ ...m, ids: (me.lists || []).includes(m.id) ? [sid] : [] }));
      // 스위치 '보기만': 신청 기간을 모두 닫힌 것으로 보여 줌 (취소 버튼은 화면에서 숨김, 보안 규칙도 막음)
      if (gateInfo().gate !== "open") data.settings.periods = (data.settings.periods || []).map((p) => ({ ...p, force: "closed" }));
    }
    data.students = clone(students(data.courses).students);
    if (withRequests) {
      data.requests = requestList();
      const reflected = overlayApproved(data.students, data.requests);
      if (admin && reflected.length) markReflected(reflected);
    }
    return data;
  }

  // 저장: 바뀐 문서만 한 번에(batch) 씀. 실패하면 화면에 알리고 서버 값으로 되돌아감
  async function saveData(data) {
    const reqResult = withRequests ? await saveRequests(data.requests || []) : { writes: 0 };
    if (student) return { writes: reqResult.writes };
    if (!admin) return { writes: reqResult.writes + (await savePhrases(data)) };
    const pub = { courses: data.courses, bundleSeq: data.bundleSeq,
      settings: { ...pick(data.settings, PUBLIC_KEYS), listsMeta: listsMeta(data.settings.lists) } };
    const shared = { settings: pick(data.settings, SHARED_KEYS) };
    const myPh = { ...((st.priv || {}).myPhrases || {}), ...(data.myPhrases || {}) };
    // classMath 도 넣어 둠: 반별 수학담임만 바뀌어도 private 을 다시 써서 Apps Script 가 읽는 칸이 늘 최신
    const priv = { settings: pick(data.settings, PRIVATE_KEYS), myPhrases: myPh, classMath: data.settings.classMath || {} };
    const routes = computeRoutes(data.settings);
    const j = { pub: JSON.stringify(pub), shared: JSON.stringify(shared), priv: JSON.stringify(priv), routes: JSON.stringify(routes) };
    const b = writeBatch(db);
    let n = 0;
    const meta = { updatedAt: serverTimestamp(), updatedBy: who || "" };
    const gate = GATES.includes(data.settings.studentGate) ? data.settings.studentGate : "open";
    if (j.pub !== JSON.stringify(st.pub || {})) { b.set(doc(db, "sc_config", "public"), { json: j.pub, gate, ...meta }); n++; }
    if (j.shared !== JSON.stringify(st.shared || {}) || !st.sharedExists) { b.set(doc(db, "sc_config", "shared"), { json: j.shared, ...meta }); n++; }
    if (j.priv !== JSON.stringify(st.priv || {})) {
      b.set(doc(db, "sc_config", "private"), { json: j.priv, classMath: data.settings.classMath || {}, ...meta }); n++;
    }
    if (j.routes !== st.routesJson) {
      b.set(doc(db, "sc_config", "routes"), { periods: computeRoutes(data.settings, (d) => Timestamp.fromDate(d)), ...meta }); n++;
    }
    if (!n) return { writes: reqResult.writes };
    const before = { pub: st.pub, shared: st.shared, priv: st.priv, sharedExists: st.sharedExists, routesJson: st.routesJson };
    st.pub = pub; st.shared = shared; st.priv = priv; st.sharedExists = true; st.routesJson = j.routes;
    written.pub = j.pub; written.shared = j.shared; written.priv = j.priv;
    try {
      await b.commit();
    } catch (e) {
      Object.assign(st, before);
      onError?.(new Error(`저장하지 못했습니다 (${e.code || e.message}). 행정실 계정인지 확인하고 다시 시도하세요.`));
      return { error: e };
    }
    const hm = await syncStudents(data.settings);
    const sf = await syncStaff(before.priv, before.shared, priv, shared);
    return { writes: n + reqResult.writes + hm + sf };
  }

  // 설정 › 담임 계정 연결 → sc_staff/{이메일} (담임 화면 로그인 권한)
  //  · 연결한 계정: role 'homeroom', hrIds = 그 이름의 L&C담임(l-)·수학담임(m-) ID
  //  · 연결을 푼 계정: 담임 문서만 지움 (관리자 문서는 절대 바꾸거나 지우지 않음)
  //  · 계정 목록이나 담임 명단이 바뀐 저장에서만 실행
  async function syncStaff(oldPriv, oldShared, newPriv, newShared) {
    const accOf = (p) => ((p || {}).settings?.accounts || []).filter((a) => a && a.email && a.name);
    const names = (s, k) => (s || {}).settings?.[k] || [];
    const key = (p, s) => JSON.stringify([accOf(p), names(s, "lncTeachers"), names(s, "mathTeachers")]);
    if (key(oldPriv, oldShared) === key(newPriv, newShared)) return 0;
    const lnc = names(newShared, "lncTeachers"), math = names(newShared, "mathTeachers");
    const idsOf = (name) => [...(lnc.includes(name) ? ["l-" + name] : []), ...(math.includes(name) ? ["m-" + name] : [])];
    const me = String(who || "").toLowerCase();
    const want = new Map(accOf(newPriv).map((a) => [a.email.toLowerCase(), a.name]));
    const gone = accOf(oldPriv).map((a) => a.email.toLowerCase()).filter((e) => !want.has(e));
    let n = 0; const skipped = [];
    for (const [email, name] of want) {
      if (email === me) { skipped.push(email); continue; }
      try {
        const ref = doc(db, "sc_staff", email); const cur = await getDoc(ref);
        if (cur.exists() && cur.data().role !== "homeroom") { skipped.push(email); continue; }
        const hrIds = idsOf(name);
        if (cur.exists() && cur.data().name === name && JSON.stringify(cur.data().hrIds || []) === JSON.stringify(hrIds)) continue;
        await writeBatch(db).set(ref, { name, role: "homeroom", hrIds, updatedAt: serverTimestamp(), updatedBy: who || "" }).commit(); n++;
      } catch (e) { onError?.(new Error(`담임 계정(${email}) 권한을 저장하지 못했습니다 (${e.code || e.message}).`)); }
    }
    for (const email of gone) {
      if (email === me) continue;
      try {
        const ref = doc(db, "sc_staff", email); const cur = await getDoc(ref);
        if (cur.exists() && cur.data().role === "homeroom") { await writeBatch(db).delete(ref).commit(); n++; }
      } catch (e) { onError?.(new Error(`담임 계정(${email}) 권한을 지우지 못했습니다 (${e.code || e.message}).`)); }
    }
    if (skipped.length) onError?.(new Error(`관리자 계정이거나 지금 로그인한 계정이라 담임 권한을 만들지 않았습니다: ${skipped.join(", ")}`));
    return n;
  }

  // 학생 문서의 hrMath(반별 수학담임)·lists(들어 있는 대상 명단)를 설정과 맞춤
  //  · hrMath: 보안 규칙이 '내 반 학생'을 이 칸으로 확인함
  //  · lists : 학생 화면이 '내가 대상인 규칙'을 고를 때 씀 (다른 학생 명단은 학생에게 안 보임)
  //  행정실이 설정을 저장할 때, 그리고 행정실 화면을 열 때(가져오기로 새로 들어온 학생 반영) 실행
  async function syncStudents(settings) {
    if (!admin) return 0;
    const S = settings || getData().settings;
    const want = (sid, s) => ({ hrMath: mathFor(s.cls, S.classMath),
      lists: (S.lists || []).filter((l) => (l.ids || []).map(String).includes(sid)).map((l) => l.id).sort() });
    const same = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);
    const changes = Object.entries(st.raw).filter(([sid, s]) => {
      if (s.inactive) return false; const w = want(sid, s);
      return (s.hrMath || "") !== w.hrMath || !same(s.lists, w.lists);
    });
    if (!changes.length) return 0;
    try {
      for (let i = 0; i < changes.length; i += 400) {
        const b = writeBatch(db);
        for (const [sid, s] of changes.slice(i, i + 400)) b.update(doc(db, "sc_students", sid), want(sid, s));
        await b.commit();
      }
      for (const [sid, s] of changes) Object.assign(s, want(sid, s));
      return changes.length;
    } catch (e) {
      onError?.(new Error(`반별 수학담임·대상 명단을 학생 명단에 반영하지 못했습니다 (${e.code || e.message}). 다시 저장해 주세요.`));
      return 0;
    }
  }

  // 담임 개인 고정문구: 내 담임 표시의 것만 내 문서에
  async function savePhrases(data) {
    const mine = pick(data.myPhrases || {}, hrIds);
    const json = JSON.stringify(mine);
    if (json === JSON.stringify(st.phr || {})) return 0;
    const before = st.phr; st.phr = mine; written.phr = json;
    try { await writeBatch(db).set(doc(db, "sc_phrases", who), { json, updatedAt: serverTimestamp() }).commit(); return 1; }
    catch (e) { st.phr = before; onError?.(new Error(`고정문구를 저장하지 못했습니다 (${e.code || e.message}).`)); return 0; }
  }

  // 바뀐 신청만 한 건씩 저장
  //  · 고칠 때: 트랜잭션 — 화면이 본 rev 와 서버 rev 가 같을 때만 (아니면 '이미 처리됨' 안내)
  //  · 새로 만들 때: 신청·메모를 한 번에(batch). 없는 문서는 담임·학생이 읽을 수 없어서 트랜잭션을 쓰지 않음
  //  · 작성 시각(createdAt)은 새로 만들 때 서버 시각으로 한 번만 넣고, 고칠 때는 건드리지 않음
  // 시간표 시트에 반영된 것이 확인된 승인 신청에 sheetReflectedAt 을 남김 (행정실 화면을 열 때, 신청마다 한 번)
  const marking = new Set();
  function markReflected(ids) {
    const todo = ids.filter((id) => !marking.has(id)); if (!todo.length) return;
    todo.forEach((id) => marking.add(id));
    const at = new Date().toISOString();
    const list = requestList().filter((r) => todo.includes(r.id)).map((r) => ({ ...r, sheetReflectedAt: at }));
    Promise.resolve().then(() => saveRequests(list)).catch(() => {}).finally(() => todo.forEach((id) => marking.delete(id)));
  }

  async function saveRequests(list) {
    const known = Object.fromEntries(requestList().map((r) => [r.id, r]));
    // conflicts(시간 겹침)는 화면이 그때그때 다시 계산하는 값이라 그것만 바뀐 건 저장하지 않음
    const strip = (r) => { const { _rev, _sheetPending, conflicts, ...x } = r; return JSON.stringify(x); };
    let writes = 0; const conflicts = [];
    for (const r of list) {
      const base = known[r.id];
      if (base && strip(base) === strip(r)) continue;
      const baseRev = base ? base._rev : null;
      if (base && r._rev !== undefined && r._rev !== baseRev) { conflicts.push(r.id); continue; } // 화면이 오래된 값을 보고 바꿈
      const { top, pub, priv } = splitRequest(r);
      const ref = doc(db, "sc_requests", r.id), mref = doc(db, "sc_memos", r.id);
      const memo = (rev) => ({ json: JSON.stringify(priv), rev, homeroom: top.homeroom, ...(top.byHr ? { byHr: top.byHr } : {}), updatedAt: serverTimestamp() });
      const body = (rev) => ({ ...top, pub: JSON.stringify(pub), rev, updatedAt: serverTimestamp(), updatedBy: who || "" });
      try {
        if (!base) {
          const b = writeBatch(db);
          b.set(ref, { ...body(1), createdAt: serverTimestamp() });
          if (!student) b.set(mref, memo(1));   // 학생은 메모를 못 씀 (이력은 pub 에 있음)
          await b.commit();
        } else {
          await runTransaction(db, async (tx) => {
            const cur = await tx.get(ref);
            const curRev = cur.exists() ? cur.data().rev || 0 : null;
            if (curRev !== (r._rev ?? baseRev)) throw Object.assign(new Error("stale"), { code: "sc/stale" });
            tx.update(ref, body(curRev + 1));
            if (!student) tx.set(mref, memo(curRev + 1));
          });
        }
        writes++;
      } catch (e) {
        if (e.code === "sc/stale") conflicts.push(r.id);
        else onError?.(new Error(`신청을 저장하지 못했습니다 (${e.code || e.message}).`));
      }
    }
    if (conflicts.length) onConflict?.(conflicts);
    return { writes, conflicts };
  }

  return {
    ready, getData, saveData, loadStudents, syncStudents: () => syncStudents(), gateInfo,
    studentInfo: () => ({ count: Object.values(st.raw).filter((s) => !s.inactive).length, at: st.studentsAt, unmatched: st.derived?.unmatched || 0 }),
    close() { unsubs.forEach((u) => u()); },
  };
}
