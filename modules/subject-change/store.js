// 과목 변경 — Firestore 저장소 (전용 프로젝트 quetta-subject-change)
//  화면 엔진(engine.js)은 예전처럼 data 한 덩어리를 읽고 쓰고, 이 파일이 Firestore 문서로 나눠 저장함
//   · sc_config/public  { json, updatedAt, updatedBy }  학생도 읽음: 수업·묶음·신청 기간·안내 문구·기능
//   · sc_config/private { json, classMath, updatedAt, updatedBy }  직원만: 담임 명단·반별 수학담임·대상 명단·행정실 담당자·고정문구
//        classMath 는 Apps Script(가져오기)가 반별 수학담임을 읽는 칸이라 json 밖에도 따로 둠
//   · sc_config/routes  { periods: { <신청 규칙 ID>: { start, end, kinds: { <종류>: { need, except, sids?, bans? } } } } }
//        보안 규칙이 학생 신청의 기간·담임 승인 생략 가능 여부를 확인할 때 읽음 (설정 저장 때마다 다시 만듦)
//   · sc_students/{학번} (Apps Script 가 넣음) → 시간표 칸을 수업 목록과 맞춰 화면용 students 로 바꿈
//  Firestore 는 배열 안 배열(수업 시간 [["월",1],…])을 못 담아서 public·private 본문은 JSON 문자열로 저장
import {
  doc, collection, onSnapshot, getDocs, writeBatch, serverTimestamp, Timestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { buildIndex, matchSlots } from "./matcher.js";

export const PUBLIC_KEYS = ["bundles", "periods", "hiddenCourses", "courseStatus", "videoOk", "features",
  "introMsg", "noticeMsg", "closedMsg", "noBundleMsg", "sameTimeMsg"];
export const PRIVATE_KEYS = ["phrases", "staff", "lists", "accounts", "classMath", "mathTeachers", "lncTeachers",
  "crossProxy", "hiddenSubjects"];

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

export function createStore(db, { defaults, who, onError, onRemoteChange } = {}) {
  const st = { pub: null, priv: null, routesJson: null, raw: {}, studentsAt: null, derived: null, derivedKey: "" };
  const written = { pub: "", priv: "", routes: "" };
  const unsubs = [];
  let resolveReady;
  const ready = new Promise((r) => { resolveReady = r; });
  const seen = { pub: false, priv: false };
  const maybeReady = () => { if (seen.pub && seen.priv) resolveReady(); };
  const parse = (snap) => { try { return snap.exists() && snap.data().json ? JSON.parse(snap.data().json) : {}; } catch { return {}; } };
  const err = (what) => (e) => onError?.(new Error(`${what}을(를) 읽지 못했습니다 (${e.code || e.message})`));

  unsubs.push(onSnapshot(doc(db, "sc_config", "public"), (s) => {
    const v = parse(s); const changed = seen.pub && JSON.stringify(v) !== written.pub;
    st.pub = v; seen.pub = true; maybeReady(); if (changed) onRemoteChange?.("public");
  }, err("공개 설정")));
  unsubs.push(onSnapshot(doc(db, "sc_config", "private"), (s) => {
    const v = parse(s); const changed = seen.priv && JSON.stringify(v) !== written.priv;
    st.priv = v; seen.priv = true; maybeReady(); if (changed) onRemoteChange?.("private");
  }, err("직원용 설정")));

  async function loadStudents() {
    const snap = await getDocs(collection(db, "sc_students"));
    st.raw = Object.fromEntries(snap.docs.map((d) => [d.id, d.data()]));
    st.studentsAt = new Date();
    st.derivedKey = "";
  }

  function students(courses) {
    const key = JSON.stringify(courses) + "|" + (st.studentsAt?.getTime() || 0);
    if (key !== st.derivedKey) { st.derived = deriveStudents(st.raw, courses); st.derivedKey = key; }
    return st.derived;
  }

  function getData() {
    const base = emptyData(defaults);
    const pub = st.pub || {}, priv = st.priv || {};
    const data = {
      ...base,
      courses: JSON.parse(JSON.stringify(pub.courses || {})),
      bundleSeq: pub.bundleSeq || 1,
      myPhrases: JSON.parse(JSON.stringify(priv.myPhrases || {})),
      settings: { ...base.settings, ...JSON.parse(JSON.stringify(pub.settings || {})), ...JSON.parse(JSON.stringify(priv.settings || {})) },
    };
    data.students = JSON.parse(JSON.stringify(students(data.courses).students));
    return data;
  }

  // 저장: 바뀐 문서만 한 번에(batch) 씀. 실패하면 화면에 알리고 서버 값으로 되돌아감
  async function saveData(data) {
    const pub = { courses: data.courses, bundleSeq: data.bundleSeq, settings: pick(data.settings, PUBLIC_KEYS) };
    const myPh = { ...((st.priv || {}).myPhrases || {}), ...(data.myPhrases || {}) };
    const priv = { settings: pick(data.settings, PRIVATE_KEYS), myPhrases: myPh };
    const routes = computeRoutes(data.settings);
    const j = { pub: JSON.stringify(pub), priv: JSON.stringify(priv), routes: JSON.stringify(routes) };
    const b = writeBatch(db);
    let n = 0;
    const meta = { updatedAt: serverTimestamp(), updatedBy: who || "" };
    if (j.pub !== JSON.stringify(st.pub || {})) { b.set(doc(db, "sc_config", "public"), { json: j.pub, ...meta }); n++; }
    if (j.priv !== JSON.stringify(st.priv || {})) {
      b.set(doc(db, "sc_config", "private"), { json: j.priv, classMath: data.settings.classMath || {}, ...meta }); n++;
    }
    if (j.routes !== st.routesJson) {
      b.set(doc(db, "sc_config", "routes"), { periods: computeRoutes(data.settings, (d) => Timestamp.fromDate(d)), ...meta }); n++;
    }
    if (!n) return { writes: 0 };
    const before = { pub: st.pub, priv: st.priv, routesJson: st.routesJson };
    st.pub = pub; st.priv = priv; st.routesJson = j.routes;
    written.pub = j.pub; written.priv = j.priv;
    try {
      await b.commit();
      return { writes: n };
    } catch (e) {
      Object.assign(st, before);
      onError?.(new Error(`저장하지 못했습니다 (${e.code || e.message}). 행정실 계정인지 확인하고 다시 시도하세요.`));
      return { error: e };
    }
  }

  return {
    ready, getData, saveData, loadStudents,
    studentInfo: () => ({ count: Object.values(st.raw).filter((s) => !s.inactive).length, at: st.studentsAt, unmatched: st.derived?.unmatched || 0 }),
    close() { unsubs.forEach((u) => u()); },
  };
}
