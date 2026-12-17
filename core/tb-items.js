// 교재 목록(textbook_items) 공용 구독 — 무료 사용량(하루 읽기 5만) 아끼기용
//  · 처음 한 번만 전체(약 3천 건)를 읽고, 이 브라우저의 IndexedDB에 저장해 둠
//  · 다음부터는 저장본을 바로 보여 주고, 서버에서는 '수정'·'동기화' 시각이 저장본보다 새 문서만 받음
//  · 삭제(목록 리뉴·파일 갱신)는 textbook_meta/cacheVer 가 바뀌면 감지 → 그때만 전체를 다시 읽음
//  · 저장본이 7일보다 오래됐으면 전체를 다시 읽음 (혹시 놓친 삭제 정리)
//  · 교재 목록에는 학생 개인정보가 없어서 브라우저에 저장해도 됨 (입출고 기록은 저장하지 않음)
import {
  collection, doc, onSnapshot, getDocs, query, where, Timestamp, setDoc, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const ITEMS = "textbook_items";
const VER = ["textbook_meta", "cacheVer"];
const MAX_AGE = 7 * 864e5;
const DBN = "qsa-cache", STORE = "kv", KEY = "textbook_items";

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DBN, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function load() {
  try {
    const d = await idb();
    return await new Promise((res) => { const q = d.transaction(STORE).objectStore(STORE).get(KEY); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); });
  } catch (e) { return null; }
}
async function save(v) {
  try { const d = await idb(); d.transaction(STORE, "readwrite").objectStore(STORE).put(v, KEY); } catch (e) { /* 저장 실패해도 화면은 정상 */ }
}
// 시각은 [초, 나노초] 로 정확히 비교 (한 번에 쓴 묶음은 같은 시각이라, 반올림하면 그 묶음을 매번 다시 읽게 됨)
const isTs = (t) => t && typeof t.seconds === "number" && typeof t.nanoseconds === "number";
const key = (t) => (isTs(t) ? [t.seconds, t.nanoseconds] : null);
const later = (a, b) => (!b ? a : !a ? b : a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]) ? a : b);
const ms = (t) => (isTs(t) ? t.seconds * 1000 + Math.floor(t.nanoseconds / 1e6) : 0);
// IndexedDB 에는 Timestamp 객체가 그대로 안 들어가서 {__ts:[초,나노초]} 로 바꿔 저장
const pack = (o) => { const r = {}; for (const [k, v] of Object.entries(o)) r[k] = isTs(v) ? { __ts: key(v) } : v; return r; };
const unpack = (o) => { const r = {}; for (const [k, v] of Object.entries(o)) r[k] = v && typeof v === "object" && Array.isArray(v.__ts) ? new Timestamp(v.__ts[0], v.__ts[1]) : v; return r; };

/** 다른 화면이 교재를 '지웠을 때' 호출 → 모든 화면이 전체를 다시 읽게 함 */
export function bumpItemsVersion(db) {
  return setDoc(doc(db, ...VER), { at: serverTimestamp() }, { merge: true }).catch(() => {});
}

/** onChange(items[]) — items: [{id, ...data}], onError(e) */
export function watchItems(db, onChange, onError) {
  let map = new Map(), t수정 = null, t동기화 = null, ver = null, loaded = false, stopped = false;
  let verUnsub = null, delta = [], saveTimer = null;
  const emit = () => { if (!stopped) onChange([...map.values()]); };
  const persist = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 1000);
  };
  function flush() { saveTimer = null; return save({ docs: [...map.values()].map(pack), t수정, t동기화, ver, at: savedAt }); }
  let savedAt = Date.now();   // 전체를 읽은 시각 (7일 지나면 다시 전체)
  const absorb = (d) => {
    const v = { id: d.id, ...d.data() };
    map.set(d.id, v);
    t수정 = later(key(v.수정), t수정); t동기화 = later(key(v.동기화), t동기화);
  };
  const stopDelta = () => { delta.forEach((u) => u()); delta = []; };
  function startDelta() {
    stopDelta();
    for (const [field, since] of [["수정", t수정], ["동기화", t동기화]]) {
      const q = query(collection(db, ITEMS), where(field, ">", since ? new Timestamp(since[0], since[1]) : new Timestamp(0, 0)));
      delta.push(onSnapshot(q, (snap) => {
        let n = 0;
        snap.docChanges().forEach((c) => { if (c.type !== "removed") { absorb(c.doc); n++; } });
        if (n) { emit(); persist(); }
      }, onError));
    }
  }
  async function fullLoad() {
    const snap = await getDocs(collection(db, ITEMS));
    map = new Map(); t수정 = null; t동기화 = null;
    snap.forEach(absorb);
    savedAt = Date.now(); loaded = true; emit(); persist();
  }
  (async () => {
    const c = await load();
    if (stopped) return;
    if (c && Date.now() - (c.at || 0) < MAX_AGE) {
      map = new Map(c.docs.map((x) => { const v = unpack(x); return [v.id, v]; }));
      t수정 = c.t수정 || null; t동기화 = c.t동기화 || null; ver = c.ver ?? null; savedAt = c.at; loaded = true;
      emit();
    }
    verUnsub = onSnapshot(doc(db, ...VER), async (s) => {
      const v = s.exists() ? ms(s.data().at) : 0;
      if (s.metadata.hasPendingWrites) return;          // 서버 시각이 정해진 뒤에 판단
      if (loaded && v === ver) { if (!delta.length) startDelta(); return; }
      ver = v;                                          // 처음이거나 누가 교재를 지움 → 전체 다시 읽기
      stopDelta();
      try { await fullLoad(); } catch (e) { onError?.(e); return; }
      if (!stopped) startDelta();
    }, () => {
      // cacheVer 를 못 읽으면(규칙 미게시 등) 예전처럼 전체 구독
      stopDelta();
      delta.push(onSnapshot(collection(db, ITEMS), (snap) => { map = new Map(); snap.forEach(absorb); loaded = true; emit(); }, onError));
    });
  })();
  return () => { stopped = true; if (saveTimer) { clearTimeout(saveTimer); flush(); } verUnsub?.(); stopDelta(); };
}
