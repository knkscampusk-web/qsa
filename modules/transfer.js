// 인원관리 › 전입신고 (기존 '전입신고 관리' 앱 quetta-transfer-v2 이식)
//  화면(page): board 현황판 · students 학생 관리 · schedule 전입신고 스케줄 · suneung 수능 원서접수
//              vehicle 원서접수 차량 · docs 전입신고 서류 · settings 명단·반·서류 설정(교무만)
//  권한: 'transfer' = 교무(전체 반·설정) / 'transfer-class' = 담임(계정 classes 의 반만 — 보안 규칙이 같은 기준으로 막음)
//  데이터
//   · transfer_roster/{생활반}  { cls, students:[{id,name,gender,status}], at }   ← 정규 마스터(너구리굴 transferRoster) 반+그룹 (예: M2)
//   · transfer_records/{학번}   { cls, form, insurance, idCard, military, round, notes, withdrawn,
//                                 online, charter, snIdCard, qualDoc, offlineDocs, vehicle, snNotes, updatedBy, updatedAt }
//        서류 값: 0 미확인 · 1 담임확인(✓) · 2 완료(✓✓)  / 수능 서류: 0 · 2
//   · transfer_schedules/{id}   { cls, round, date, notes, statusOverride, updatedAt }
//   · transfer_meta/classes {list:{반:{teacher,category}}} · docs {linkForm,linkIns,linkSample,sampleType}
//                    vehicles {list:[{date,period,time,vehicle,capacity}]} · roster {at,tab,count,by}
//  읽기 절약: 하위 화면끼리 같은 구독을 같이 쓰고, 전입신고 화면을 떠나도 10분은 유지(다시 들어오면 읽기 0)
import {
  collection, doc, onSnapshot, setDoc, addDoc, updateDoc, deleteDoc, writeBatch, query, where, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { ACCESS_REQUEST_URL } from "../core/config.js";

const C = { roster: "transfer_roster", rec: "transfer_records", sch: "transfer_schedules", meta: "transfer_meta" };
const DOCS4 = [["form", "전입신고서"], ["insurance", "건강보험증"], ["idCard", "신분증"], ["military", "징병검사"]];
const SN5 = [["online", "온라인"], ["charter", "초본"], ["snIdCard", "신분증"], ["qualDoc", "학력증빙서류"], ["offlineDocs", "온라인X"]];
const ROUNDS = ["1차", "2차", "3차", "개별완료"];
const TITLES = { board: "현황판", students: "학생 관리", schedule: "전입신고 스케줄", suneung: "수능 원서접수", vehicle: "수능 원서접수 차량", docs: "전입신고 서류", settings: "명단·반·서류 설정" };
const XLSX_URL = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
const KEEP_MS = 10 * 60e3;

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fmtDate = (s) => { const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) return s || ""; const d = new Date(+m[1], m[2] - 1, +m[3]); return `${+m[2]}.${+m[3]}(${"일월화수목금토"[d.getDay()]})`; };
const byKo = (a, b) => String(a).localeCompare(String(b), "ko", { numeric: true });
function loadScript(g, src) {
  if (window[g]) return Promise.resolve();
  return new Promise((res, rej) => { const t = document.createElement("script"); t.src = src; t.onload = res; t.onerror = () => rej(new Error("스크립트를 불러오지 못했습니다")); document.head.append(t); });
}
// 구글 드라이브 공유 링크 → 직접 다운로드 / 미리보기
const driveId = (u) => (String(u || "").match(/\/d\/([\w-]{10,})/) || String(u || "").match(/[?&]id=([\w-]{10,})/) || [])[1] || "";
const driveDown = (u) => (driveId(u) ? `https://drive.google.com/uc?export=download&id=${driveId(u)}` : u);
const drivePreview = (u) => (driveId(u) ? `https://drive.google.com/file/d/${driveId(u)}/preview` : "");

// ── 공용 구독 (하위 화면끼리 공유) ──
let store = null;
function openStore(ctx, staff, myClasses) {
  const key = `${staff ? "staff" : "class"}|${myClasses.join(",")}`;
  if (store && store.key === key) { clearTimeout(store.closeTimer); store.refs++; return store; }
  if (store) store.close();
  const { db } = ctx;
  const s = { key, refs: 1, roster: new Map(), recs: new Map(), schedules: [], meta: { classes: {}, docs: {}, vehicles: [], roster: null },
    listeners: new Set(), unsubs: [], err: "", ready: { roster: false, recs: false } };
  const fire = () => s.listeners.forEach((f) => f());
  const onErr = (what) => (e) => { s.err = `${what}을(를) 읽지 못했습니다 (${e.code || e.message}). 권한·보안 규칙을 확인하세요.`; fire(); };
  if (staff) {
    s.unsubs.push(onSnapshot(collection(db, C.roster), (snap) => { s.roster = new Map(snap.docs.map((d) => [d.id, d.data().students || []])); s.ready.roster = true; fire(); }, onErr("명단")));
    s.unsubs.push(onSnapshot(collection(db, C.rec), (snap) => {
      snap.docChanges().forEach((c) => { if (c.type === "removed") s.recs.delete(c.doc.id); else s.recs.set(c.doc.id, c.doc.data()); });
      s.ready.recs = true; fire();
    }, onErr("전입신고 기록")));
  } else {
    let left = myClasses.length * 2;
    const done = () => { if (--left <= 0) { s.ready.roster = true; s.ready.recs = true; } };
    if (!myClasses.length) { s.ready.roster = true; s.ready.recs = true; }
    for (const cls of myClasses) {
      let first1 = true, first2 = true;
      s.unsubs.push(onSnapshot(doc(db, C.roster, cls), (d) => { if (d.exists()) s.roster.set(cls, d.data().students || []); else s.roster.delete(cls); if (first1) { first1 = false; done(); } fire(); }, onErr("명단")));
      s.unsubs.push(onSnapshot(query(collection(db, C.rec), where("cls", "==", cls)), (snap) => {
        snap.docChanges().forEach((c) => { if (c.type === "removed") s.recs.delete(c.doc.id); else s.recs.set(c.doc.id, c.doc.data()); });
        if (first2) { first2 = false; done(); } fire();
      }, onErr("전입신고 기록")));
    }
  }
  s.unsubs.push(onSnapshot(collection(db, C.sch), (snap) => { s.schedules = snap.docs.map((d) => ({ id: d.id, ...d.data() })); fire(); }, onErr("스케줄")));
  for (const k of ["classes", "docs", "vehicles", "roster"]) {
    s.unsubs.push(onSnapshot(doc(db, C.meta, k), (d) => {
      const v = d.exists() ? d.data() : null;
      s.meta[k] = k === "classes" ? (v?.list || {}) : k === "vehicles" ? (v?.list || []) : v || (k === "docs" ? {} : null);
      fire();
    }, () => {}));
  }
  s.close = () => { s.unsubs.forEach((u) => u()); s.unsubs = []; if (store === s) store = null; };
  s.release = () => { if (--s.refs <= 0) { clearTimeout(s.closeTimer); s.closeTimer = setTimeout(s.close, KEEP_MS); } };
  store = s;
  return s;
}

export async function mount(el, ctx, page = "board") {
  const { db, profile } = ctx;
  const staff = profile?.role === "admin" || (profile?.menus || []).includes("transfer");
  const myClasses = staff ? [] : [...(profile?.classes || [])].sort(byKo);
  if (page === "settings" && !staff) { el.innerHTML = `<div class="notice notice-error">교무 권한(전입신고 전체)이 있어야 열 수 있습니다.</div>`; return; }
  const S = openStore(ctx, staff, myClasses);
  const who = () => profile?.name || ctx.user?.displayName || (ctx.user?.email || "").split("@")[0] || "직원";

  // ── 파생 데이터 ──
  const classList = () => (staff ? [...S.roster.keys()].sort(byKo) : myClasses);
  const students = () => {
    const out = [];
    for (const cls of classList()) for (const st of S.roster.get(cls) || []) out.push({ ...st, id: String(st.id), cls });
    return out;
  };
  const rec = (id) => S.recs.get(String(id)) || {};
  const isOut = (s) => !!rec(s.id).withdrawn || s.status === "퇴원";
  const transferDone = (id) => { const r = rec(id); return (r.form === 2 && r.idCard === 2) || r.round === "개별완료"; };
  const clsInfo = (cls) => S.meta.classes[cls] || {};
  const vehicles = () => S.meta.vehicles || [];
  const vTime = (v) => vehicles().find((x) => x.vehicle === v)?.time || "";
  const schStatus = (sch) => {
    if (sch.statusOverride) return sch.statusOverride;
    const t = new Date(); t.setHours(0, 0, 0, 0);
    const m = String(sch.date || "").match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) return "예정";
    const diff = Math.floor((t - new Date(+m[1], m[2] - 1, +m[3])) / 864e5);
    return diff < 0 ? "예정" : diff <= 6 ? "진행" : "완료";
  };
  const stBadge = (st) => `<span class="badge ${st === "완료" ? "done" : st === "진행" ? "tf-gold" : ""}">${st}</span>`;
  // 저장 (담임 규칙: cls 가 담당 반이어야 함 → 항상 현재 명단의 반을 함께 씀)
  async function saveRec(s, data) {
    try {
      await setDoc(doc(db, C.rec, String(s.id)), { ...data, cls: s.cls, updatedBy: who(), updatedAt: serverTimestamp() }, { merge: true });
    } catch (e) { msg(`저장하지 못했습니다 (${e.code || e.message})`, true); throw e; }
  }

  // ── 화면 틀 ──
  el.innerHTML = `
    <section class="card">
      <div class="card-head dark"><h2>전입신고 · ${TITLES[page] || ""}</h2><span class="tf-stat" data-stat></span></div>
      <div class="card-body tf-top" hidden><span class="muted" data-msg></span></div>
    </section>
    <div data-body></div>
    <dialog class="tf-dlg" data-dlg><div data-dlg-body></div></dialog>
    <style>
      .tf-top { padding-top: var(--s3); padding-bottom: var(--s3); }
      .tf-stat { font-size: 13px; opacity: .85; }
      .tf-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: var(--s4); }
      .tf-card { border: 1px solid var(--line); border-radius: var(--r-sm); background: rgba(255,255,255,.6); cursor: pointer; overflow: hidden; }
      .tf-card:hover { border-color: var(--teal); }
      .tf-card-h { padding: var(--s3) var(--s4); border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; align-items: baseline; }
      .tf-card-h b { font-size: 16px; } .tf-card-h span { font-size: 12px; color: var(--ink-3); }
      .tf-card-b { padding: var(--s3) var(--s4); display: grid; gap: var(--s2); }
      .tf-bar { display: grid; grid-template-columns: 74px 1fr 52px; align-items: center; gap: var(--s2); font-size: 13px; }
      .tf-bar i { display: block; height: 6px; border-radius: 3px; background: rgba(35,31,32,.08); overflow: hidden; }
      .tf-bar i b { display: block; height: 100%; background: var(--teal); }
      .tf-bar em { font-style: normal; text-align: right; font-weight: 700; color: var(--teal-ink); }
      .tf-chips { display: flex; flex-wrap: wrap; gap: var(--s1); }
      .tf-chip { border: 1px solid var(--line); background: rgba(255,255,255,.6); border-radius: 14px; padding: 4px 12px; font: inherit; font-size: 13px; cursor: pointer; }
      .tf-chip.on { background: var(--teal); color: #fff; border-color: var(--teal); }
      .tf-tog { width: 38px; height: 28px; border-radius: 6px; border: 1.5px solid var(--line); background: #fff; cursor: pointer; font: inherit; font-weight: 800; font-size: 13px; color: var(--teal-ink); }
      .tf-tog.s1 { background: #FFF6DD; border-color: #E9C46A; color: #8A6500; }
      .tf-tog.s2 { background: var(--teal); border-color: var(--teal); color: #fff; }
      .tf-tog:disabled { opacity: .3; cursor: not-allowed; }
      .tf-out td { opacity: .45; } .tf-out td.tf-keep { opacity: 1; }
      .tf-note { width: 100%; min-width: 120px; border: 1px solid transparent; background: transparent; border-radius: 6px; padding: 4px 6px; font: inherit; font-size: 13px; }
      .tf-note:hover, .tf-note:focus { border-color: var(--line); background: #fff; outline: none; }
      .tf-sel { height: 30px; border: 1px solid var(--line); border-radius: 6px; font: inherit; font-size: 13px; background: #fff; }
      .tf-by { font-size: 10px; color: var(--ink-3); }
      .badge.tf-gold { background: #FFF6DD; color: #8A6500; } .badge.tf-red { background: #FBECEC; color: var(--danger); }
      .tf-grp td { background: rgba(0,178,190,.07) !important; font-weight: 800; text-align: left; color: var(--teal-ink); }
      .tf-sch { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: var(--s3); }
      .tf-sch > div { border: 1px solid var(--line); border-radius: var(--r-sm); background: rgba(255,255,255,.6); padding: var(--s3); }
      .tf-sch-row { display: flex; flex-wrap: wrap; gap: var(--s1); align-items: center; padding: 6px 0; border-top: 1px dashed var(--line); font-size: 13px; }
      .tf-dlg { border: 0; border-radius: 14px; padding: 0; width: min(640px, 94vw); box-shadow: 0 20px 60px rgba(35,31,32,.25); }
      .tf-dlg::backdrop { background: rgba(35,31,32,.35); }
      .tf-dlg-b { padding: var(--s5); display: grid; gap: var(--s3); }
      .tf-dlg h3 { margin: 0; font-size: 16px; }
      .tf-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s3); }
      .tf-grid2 label, .tf-lab { display: grid; gap: 4px; font-size: 13px; font-weight: 700; color: var(--ink-2); }
      .tf-docbtns { display: flex; gap: var(--s3); flex-wrap: wrap; }
      .tf-frame { width: 100%; height: 70vh; border: 1px solid var(--line); border-radius: var(--r-sm); background: #fff; }
      .tf-sum { display: flex; gap: var(--s6); flex-wrap: wrap; font-size: 14px; }
      .tf-sum b { font-size: 20px; color: var(--teal-ink); margin-left: 6px; }
      .tf-link { cursor: pointer; text-decoration: underline dotted; }
      @media print { .tf-noprint { display: none !important; } }
    </style>`;
  window.lucide?.createIcons();
  const $ = (q) => el.querySelector(q);
  const body = $("[data-body]");
  const msg = (t, err = false) => { const m = $("[data-msg]"); if (m) { m.textContent = t; m.style.color = err ? "var(--danger)" : ""; m.parentElement.hidden = !t; } };
  const dlg = $("[data-dlg]");
  const openDlg = (html) => { $("[data-dlg-body]").innerHTML = html; dlg.showModal(); window.lucide?.createIcons(); return $("[data-dlg-body]"); };
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); });

  // 화면 상태
  const st = { cls: sessionStorage.getItem("tf-cls") || "", q: "", sort: "name", asc: true, snSort: "", snAsc: true, m: {} };
  // 설정 화면 안내 문구 (다시 그려도 남도록 상태에 보관)
  const setM = (k, t) => { st.m[k] = t; const x = el.querySelector(`[data-${k}]`); if (x) x.textContent = t; };
  if (st.cls && !classList().includes(st.cls) && S.ready.roster) st.cls = "";

  // 입력 중에는 다시 그리지 않음 (입력칸 보호) → 포커스가 빠지면 그림
  let pending = false, dirty = false;   // dirty: 설정 화면에서 저장 안 한 입력이 있음
  const render = () => {
    const a = document.activeElement;
    if ((a && el.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.type !== "checkbox") || dirty) { pending = true; return; }
    pending = false;
    try { PAGES[page]?.(); } catch (e) { console.error(e); body.innerHTML = `<div class="notice notice-error">화면을 그리지 못했습니다 (${esc(e.message)})</div>`; }
    const n = students().filter((s) => !isOut(s)).length;
    $("[data-stat]").textContent = S.ready.roster ? `${staff ? "전체" : myClasses.join("·") + "반"} ${n}명` : "불러오는 중…";
    if (S.err) msg(S.err, true);
    window.lucide?.createIcons();
  };
  el.addEventListener("focusout", () => setTimeout(() => { if (pending) render(); }, 0));
  let raf = 0;
  const onStore = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); };
  S.listeners.add(onStore);
  ctx.track(() => { S.listeners.delete(onStore); S.release(); });

  const noRoster = () => (staff
    ? `<div class="notice">아직 명단이 없습니다. <b>명단·반·서류 설정</b>에서 '정규 마스터에서 명단 불러오기'를 먼저 눌러 주세요.</div>`
    : myClasses.length ? `<div class="notice">담당 반(${esc(myClasses.join(", "))}) 명단이 아직 없습니다. 교무에 명단 불러오기를 요청해 주세요.</div>`
      : `<div class="notice">계정에 담당 반이 지정되지 않았습니다. 교무(계정 관리)에 담당 반 등록을 요청해 주세요.</div>`);
  const chipsHtml = (withAll = true) => `<div class="tf-chips" data-chips>${withAll ? `<button type="button" class="tf-chip ${st.cls ? "" : "on"}" data-cls="">전체</button>` : ""}${classList().map((c) => `<button type="button" class="tf-chip ${st.cls === c ? "on" : ""}" data-cls="${esc(c)}">${esc(c)}반</button>`).join("")}</div>`;
  body.addEventListener("click", (e) => {
    const c = e.target.closest("[data-cls]");
    if (c && c.closest("[data-chips]")) { st.cls = c.dataset.cls; sessionStorage.setItem("tf-cls", st.cls); render(); }
  });
  const filtered = (list) => {
    let l = st.cls ? list.filter((s) => s.cls === st.cls) : list;
    const q = st.q.trim().toLowerCase();
    if (q) l = l.filter((s) => (s.name || "").toLowerCase().includes(q) || String(s.id).includes(q));
    return l;
  };
  const togHtml = (s, f, label, val, three, disabled = false) => {
    const v = val || 0, on = three ? v : (v >= 1 ? 2 : 0);
    return `<button type="button" class="tf-tog ${on === 1 ? "s1" : on === 2 ? "s2" : ""}" data-tog="${f}" data-id="${esc(s.id)}" data-three="${three ? 1 : 0}" ${disabled ? "disabled" : ""} title="${esc(label)} (${on === 0 ? "미확인" : on === 1 ? "담임확인" : "완료"})">${on === 1 ? "✓" : on === 2 ? "✓✓" : ""}</button>`;
  };
  // 공통 입력 이벤트 (토글·회차·비고·퇴소·차량)
  const stuById = (id) => students().find((s) => s.id === String(id));
  body.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-tog]"); if (!b || b.disabled) return;
    const s = stuById(b.dataset.id); if (!s) return;
    const f = b.dataset.tog, cur = rec(s.id)[f] || 0;
    const next = b.dataset.three === "1" ? (cur >= 2 ? 0 : cur + 1) : (cur >= 1 ? 0 : 2);
    b.disabled = true;
    try { await saveRec(s, { [f]: next }); } catch (_) { /* msg 표시됨 */ }
    b.disabled = false;
  });
  body.addEventListener("change", async (e) => {
    const t = e.target, s = t.dataset.id ? stuById(t.dataset.id) : null;
    if (!s) return;
    if (t.matches("[data-round]")) await saveRec(s, { round: t.value }).catch(() => {});
    else if (t.matches("[data-out]")) await saveRec(s, { withdrawn: t.checked }).catch(() => {});
    else if (t.matches("[data-veh]")) await saveRec(s, { vehicle: t.value }).catch(() => {});
    else if (t.matches("[data-note]")) await saveRec(s, { [t.dataset.note]: t.value.trim() }).catch(() => {});
  });
  body.addEventListener("click", (e) => { const x = e.target.closest("[data-vdel]"); if (x) { dirty = true; x.closest("tr").remove(); } });
  body.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("[data-note]")) e.target.blur(); });
  body.addEventListener("input", (e) => { if (e.target.matches("[data-q]")) { st.q = e.target.value; renderKeepSearch(); } });
  const renderKeepSearch = () => { const pos = $("[data-q]")?.selectionStart; PAGES[page](); const q = $("[data-q]"); if (q) { q.focus(); q.setSelectionRange(pos, pos); } };

  // ══ 현황판 ══
  function barRow(label, n, t) { return `<div class="tf-bar"><span>${label}</span><i><b style="width:${t ? Math.round(n / t * 100) : 0}%"></b></i><em>${n}/${t}</em></div>`; }
  function statBlock(list) {
    const act = list.filter((s) => !isOut(s)), male = act.filter((s) => s.gender === "남").length;
    const cnt = (f) => act.filter((s) => rec(s.id)[f] === 2).length;
    return barRow("전입신고서", cnt("form"), act.length) + barRow("건강보험증", cnt("insurance"), act.length) + barRow("신분증", cnt("idCard"), act.length)
      + (male ? barRow("징병검사", act.filter((s) => s.gender === "남" && rec(s.id).military === 2).length, male) : "");
  }
  const PAGES = {};
  PAGES.board = () => {
    if (!S.ready.roster) { body.innerHTML = `<section class="card"><div class="card-body muted">불러오는 중…</div></section>`; return; }
    if (!classList().length || !students().length) { body.innerHTML = noRoster(); return; }
    const all = students();
    const mySch = staff ? [] : S.schedules.filter((x) => myClasses.includes(x.cls)).sort((a, b) => byKo(a.date, b.date));
    body.innerHTML = `
      ${mySch.length ? `<section class="card"><div class="card-body"><b>전입신고 일정</b> · ${mySch.map((x) => `${esc(x.cls)}반 ${esc(x.round)} ${fmtDate(x.date)} ${stBadge(schStatus(x))}`).join(" <span class='muted'>|</span> ")}</div></section>` : ""}
      <section class="card"><div class="card-body">
        <p class="muted" style="font-size:13px;margin:0 0 var(--s3)">반 카드를 누르면 그 반 학생 관리로 갑니다. ✓✓(완료)만 집계하고, 퇴소·퇴원생은 빼고 셉니다.</p>
        <div class="tf-cards">${classList().map((cls) => {
          const list = all.filter((s) => s.cls === cls), out = list.filter(isOut).length;
          return `<div class="tf-card" data-go="${esc(cls)}"><div class="tf-card-h"><b>${esc(cls)}반</b><span>${esc(clsInfo(cls).teacher || "담임 미지정")} · ${list.length - out}명${out ? ` (퇴소 ${out})` : ""}</span></div>
            <div class="tf-card-b">${statBlock(list)}</div></div>`;
        }).join("")}</div>
      </div></section>`;
    body.querySelectorAll("[data-go]").forEach((c) => c.addEventListener("click", () => { sessionStorage.setItem("tf-cls", c.dataset.go); location.hash = "#transfer-students"; }));
  };

  // ══ 학생 관리 ══
  const roundOrder = { "1차": 1, "2차": 2, "3차": 3, "개별완료": 4 };
  function sortStu(list) {
    const dir = st.asc ? 1 : -1;
    return [...list].sort((a, b) => {
      const oa = isOut(a), ob = isOut(b); if (oa !== ob) return oa ? 1 : -1;
      let c = 0;
      if (st.sort === "id") c = byKo(a.id, b.id);
      else if (st.sort === "round") c = (roundOrder[rec(a.id).round] || 9) - (roundOrder[rec(b.id).round] || 9) || byKo(a.name, b.name);
      else if (st.sort === "gender" || st.sort === "name") c = (a.gender === b.gender ? 0 : a.gender === "남" ? -1 : 1) || byKo(a.name, b.name);
      if (st.sort === "cls") c = byKo(a.cls, b.cls) || byKo(a.name, b.name);
      return c * dir;
    });
  }
  const th = (key, label, which = "sort") => `<th class="sort" data-sortkey="${key}" data-sortwhich="${which}" ${st[which] === key ? `aria-sort="${(which === "sort" ? st.asc : st.snAsc) ? "ascending" : "descending"}"` : ""}>${label}</th>`;
  body.addEventListener("click", (e) => {
    const h = e.target.closest("[data-sortkey]"); if (!h) return;
    const w = h.dataset.sortwhich, k = h.dataset.sortkey, ak = w === "sort" ? "asc" : "snAsc";
    if (st[w] === k) st[ak] = !st[ak]; else { st[w] = k; st[ak] = true; }
    render();
  });
  PAGES.students = () => {
    if (!S.ready.roster) { body.innerHTML = `<section class="card"><div class="card-body muted">불러오는 중…</div></section>`; return; }
    if (!students().length) { body.innerHTML = noRoster(); return; }
    const list = sortStu(filtered(students()));
    const groups = st.cls ? [st.cls] : classList().filter((c) => list.some((s) => s.cls === c));
    const showCls = !st.cls;
    const row = (s) => {
      const r = rec(s.id), out = isOut(s);
      return `<tr class="${out ? "tf-out" : ""}">
        <td>${esc(s.id)}</td><td class="left"><b>${esc(s.name)}</b> ${out ? `<span class="badge tf-red">${s.status === "퇴원" && !r.withdrawn ? "퇴원(마스터)" : "퇴소"}</span>` : ""}</td>
        <td>${esc(s.gender || "-")}</td>${showCls ? `<td>${esc(s.cls)}</td>` : ""}
        ${DOCS4.map(([f, l]) => `<td>${togHtml(s, f, l, r[f], true, out || (f === "military" && s.gender === "여"))}</td>`).join("")}
        <td><select class="tf-sel" data-round data-id="${esc(s.id)}" ${out ? "disabled" : ""}><option value="">-</option>${ROUNDS.map((v) => `<option ${r.round === v ? "selected" : ""}>${v}</option>`).join("")}</select></td>
        <td class="left"><input class="tf-note" data-note="notes" data-id="${esc(s.id)}" value="${esc(r.notes || "")}" placeholder="비고">${r.updatedBy ? `<div class="tf-by">${esc(r.updatedBy)}</div>` : ""}</td>
        <td class="tf-keep"><input type="checkbox" data-out data-id="${esc(s.id)}" ${r.withdrawn ? "checked" : ""} title="퇴소" style="accent-color:var(--danger)"></td>
      </tr>`;
    };
    const cols = 10 + (showCls ? 1 : 0);
    let rows = "";
    for (const g of groups) {
      const gl = list.filter((s) => s.cls === g);
      if (!gl.length) continue;
      if (groups.length > 1) rows += `<tr class="tf-grp"><td colspan="${cols}">${esc(g)}반 <span class="muted" style="font-weight:400">${esc(clsInfo(g).teacher || "")} · ${gl.filter((s) => !isOut(s)).length}명</span></td></tr>`;
      rows += gl.map(row).join("");
    }
    const mySch = staff ? [] : S.schedules.filter((x) => myClasses.includes(x.cls)).sort((a, b) => byKo(a.date, b.date));
    body.innerHTML = `
      ${!staff ? `<section class="card"><div class="card-body">
        ${mySch.length ? `<div style="margin-bottom:var(--s3)"><b>전입신고 일정</b> · ${mySch.map((x) => `${esc(x.cls)}반 ${esc(x.round)} ${fmtDate(x.date)} ${stBadge(schStatus(x))}`).join(" <span class='muted'>|</span> ")}</div>` : ""}
        <div class="tf-cards">${myClasses.map((c) => `<div class="tf-card" style="cursor:default"><div class="tf-card-h"><b>${esc(c)}반</b><span>${students().filter((s) => s.cls === c && !isOut(s)).length}명</span></div><div class="tf-card-b">${statBlock(students().filter((s) => s.cls === c))}</div></div>`).join("")}</div>
      </div></section>` : ""}
      <section class="card"><div class="card-body">
        <div class="filters tf-noprint">${classList().length > 1 ? chipsHtml() : ""}
          <input class="input" data-q placeholder="이름 또는 학번" value="${esc(st.q)}" style="width:180px">
          <span style="flex:1"></span>
          <button class="btn btn-line btn-sm" type="button" data-xls><i data-lucide="file-down"></i>엑셀</button>
          <button class="btn btn-line btn-sm" type="button" data-print><i data-lucide="printer"></i>인쇄</button>
        </div>
        <p class="muted tf-noprint" style="font-size:12px;margin:var(--s2) 0 var(--s3)">서류 칸을 누를 때마다 <b>빈칸 → ✓ 담임확인 → ✓✓ 완료</b> 순서로 바뀌고 바로 저장됩니다. 비고는 칸을 벗어나면 저장됩니다. 학생 추가·반 변경은 정규 마스터에서 하고 '명단 불러오기'로 반영합니다.</p>
        <div class="table-wrap" style="max-height:66vh;overflow:auto"><table class="table">
          <thead><tr>${th("id", "학번")}${th("name", "성명")}${th("gender", "성별")}${showCls ? th("cls", "반") : ""}${DOCS4.map(([, l]) => `<th>${l}</th>`).join("")}${th("round", "회차")}<th class="left">비고</th><th>퇴소</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="${cols}" class="muted">학생이 없습니다.</td></tr>`}</tbody></table></div>
      </div></section>`;
    $("[data-print]").onclick = () => window.print();
    $("[data-xls]").onclick = () => exportXlsx("전입신고", ["학번", "성명", "성별", "반", ...DOCS4.map(([, l]) => l), "회차", "비고", "퇴소", "최종 수정"],
      list.map((s) => { const r = rec(s.id); const v = (x) => (x === 2 ? "✓✓" : x === 1 ? "✓" : ""); return [s.id, s.name, s.gender, s.cls, ...DOCS4.map(([f]) => v(r[f])), r.round || "", r.notes || "", isOut(s) ? "O" : "", r.updatedBy || ""]; }));
  };

  // ══ 스케줄 ══
  const doneCount = (cls, round) => students().filter((s) => s.cls === cls && !isOut(s) && (rec(s.id).round || "1차") === round && rec(s.id).form === 2 && rec(s.id).idCard === 2).length;
  const canCount = (cls) => staff || myClasses.includes(cls);
  function dateTable() {
    const byDate = {};
    S.schedules.forEach((x) => { if (x.date) (byDate[x.date] ||= []).push(x); });
    const dates = Object.keys(byDate).sort();
    if (!dates.length) return `<p class="muted">등록된 일정이 없습니다.</p>`;
    let sum = 0;
    const rows = dates.map((d) => {
      const items = byDate[d].sort((a, b) => byKo(a.round, b.round) || byKo(a.cls, b.cls));
      let n = 0;
      const chips = items.map((x) => { if (!canCount(x.cls)) return `<span class="badge">${esc(x.cls)}</span>`; const c = doneCount(x.cls, x.round); n += c; return `<span class="badge">${esc(x.cls)} <span style="font-weight:400;margin-left:4px">${c}명</span></span>`; }).join(" ");
      sum += n;
      return `<tr><td><b>${fmtDate(d)}</b></td><td class="left">${chips}</td><td><span class="badge tf-gold">${esc([...new Set(items.map((x) => x.round))].join(", "))}</span></td><td>${items.some((x) => canCount(x.cls)) ? `<b style="color:var(--teal-ink)">${n}명</b>` : `<span class="muted">–</span>`}</td><td>${stBadge(schStatus(items[0]))}</td></tr>`;
    }).join("");
    const indiv = students().filter((s) => !isOut(s) && rec(s.id).round === "개별완료").length;
    return `<div class="table-wrap"><table class="table"><thead><tr><th>날짜</th><th class="left">반 (전입신고서·신분증 ✓✓ 인원)</th><th>회차</th><th>합계</th><th>상태</th></tr></thead>
      <tbody>${rows}<tr><td><b>합계</b></td><td></td><td></td><td><b>${sum}명</b>${indiv ? ` <span class="muted" style="font-size:12px">(개별완료 ${indiv}명)</span>` : ""}</td><td></td></tr></tbody></table></div>
      ${staff ? "" : `<p class="muted" style="font-size:12px;margin-top:var(--s2)">인원은 담당 반만 보입니다.</p>`}`;
  }
  PAGES.schedule = () => {
    if (!staff) {
      // 담임: 모든 반 회차를 읽기 전용으로 (수정·삭제·자동 편성은 교무만). 인원은 담당 반만 셀 수 있음(보안 규칙)
      const all = [...new Set([...Object.keys(S.meta.classes || {}), ...S.schedules.map((x) => x.cls).filter(Boolean)])]
        .sort((a, b) => (myClasses.includes(b) - myClasses.includes(a)) || byKo(a, b));
      body.innerHTML = `
        <section class="card"><div class="card-head"><h2>반별 회차</h2><span class="muted" style="font-size:12px">모든 반 일정 · 우리 반은 초록 테두리</span></div>
          <div class="card-body">${all.length ? `<div class="tf-sch">${all.map((cls) => {
            const rs = S.schedules.filter((x) => x.cls === cls).sort((a, b) => byKo(a.date, b.date));
            const mine = myClasses.includes(cls);
            return `<div${mine ? ' style="border-color:var(--teal);box-shadow:inset 0 0 0 1px var(--teal)"' : ""}><div style="display:flex;justify-content:space-between;align-items:center"><b>${esc(cls)}반${mine ? ' <span class="badge done">우리 반</span>' : ""}</b><span class="muted" style="font-size:12px">${esc(clsInfo(cls).teacher || "")}</span></div>
              ${rs.length ? rs.map((x) => `<div class="tf-sch-row"><span class="badge tf-gold">${esc(x.round)}</span><b>${fmtDate(x.date)}</b>${stBadge(x.statusOverride || schStatus(x))}${mine ? ` <span class="muted" style="font-size:12px">서류 ✓✓ ${doneCount(cls, x.round)}명</span>` : ""}</div>`).join("")
                : `<div class="tf-sch-row muted">등록된 일정이 없습니다.</div>`}</div>`;
          }).join("")}</div>` : `<p class="muted">등록된 일정이 없습니다.</p>`}</div></section>
        <section class="card"><div class="card-head"><h2>날짜별 일정</h2></div><div class="card-body">${dateTable()}</div></section>`;
      return;
    }
    if (!classList().length) { body.innerHTML = noRoster(); return; }
    body.innerHTML = `
      <section class="card"><div class="card-head"><h2>반별 회차</h2>
        <button class="btn btn-line btn-sm" type="button" data-auto><i data-lucide="wand-sparkles"></i>자동 편성</button>
        <button class="btn btn-sm" type="button" data-addsch><i data-lucide="plus"></i>일정 추가</button></div>
        <div class="card-body"><div class="tf-sch">${classList().map((cls) => {
          const rs = S.schedules.filter((x) => x.cls === cls).sort((a, b) => byKo(a.date, b.date));
          return `<div><div style="display:flex;justify-content:space-between;align-items:center"><b>${esc(cls)}반</b><span class="muted" style="font-size:12px">${esc(clsInfo(cls).teacher || "")}${clsInfo(cls).category ? ` · 조 ${esc(clsInfo(cls).category)}` : ""}</span></div>
            ${rs.length ? rs.map((x) => `<div class="tf-sch-row"><span class="badge tf-gold">${esc(x.round)}</span><b>${fmtDate(x.date)}</b>
              <select class="tf-sel" data-schst="${x.id}">${["예정", "진행", "완료"].map((v) => `<option ${(x.statusOverride || schStatus(x)) === v ? "selected" : ""}>${v}</option>`).join("")}</select>
              <button class="btn btn-line btn-sm" type="button" data-schedit="${x.id}">수정</button><button class="btn btn-danger btn-sm" type="button" data-schdel="${x.id}">삭제</button></div>`).join("")
              : `<div class="tf-sch-row muted">등록된 일정이 없습니다.</div>`}
            <button class="btn btn-line btn-sm" type="button" data-addsch="${esc(cls)}" style="margin-top:6px">+ 회차 추가</button></div>`;
        }).join("")}</div></div></section>
      <section class="card"><div class="card-head"><h2>날짜별 일정</h2></div><div class="card-body">${dateTable()}</div></section>`;
    body.querySelectorAll("[data-addsch]").forEach((b) => b.onclick = () => schDialog(null, b.dataset.addsch || ""));
    body.querySelectorAll("[data-schedit]").forEach((b) => b.onclick = () => schDialog(S.schedules.find((x) => x.id === b.dataset.schedit)));
    body.querySelectorAll("[data-schdel]").forEach((b) => b.onclick = async () => { if (!confirm("이 일정을 삭제할까요?")) return; await deleteDoc(doc(db, C.sch, b.dataset.schdel)).catch((e) => msg(`삭제 실패 (${e.code})`, true)); });
    body.querySelectorAll("[data-schst]").forEach((s) => s.onchange = async () => { await updateDoc(doc(db, C.sch, s.dataset.schst), { statusOverride: s.value, updatedAt: serverTimestamp() }).catch((e) => msg(`저장 실패 (${e.code})`, true)); });
    $("[data-auto]").onclick = autoDialog;
  };
  function schDialog(x, cls) {
    const b = openDlg(`<div class="tf-dlg-b"><h3>${x ? "일정 수정" : "일정 추가"}</h3>
      <div class="tf-grid2"><label>반<select class="select" data-f="cls">${classList().map((c) => `<option ${((x?.cls || cls) === c) ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <label>회차<select class="select" data-f="round">${["1차", "2차", "3차"].map((r) => `<option ${x?.round === r ? "selected" : ""}>${r}</option>`).join("")}</select></label>
      <label>날짜<input class="input" type="date" data-f="date" value="${esc(x?.date || "")}"></label>
      <label>메모<input class="input" data-f="notes" value="${esc(x?.notes || "")}"></label></div>
      <div class="toolbar" style="margin:0"><button class="btn" type="button" data-ok>저장</button><button class="btn btn-line" type="button" data-close>취소</button></div></div>`);
    b.querySelector("[data-ok]").onclick = async () => {
      const v = (k) => b.querySelector(`[data-f="${k}"]`).value.trim();
      if (!v("date")) return alert("날짜를 고르세요.");
      const data = { cls: v("cls"), round: v("round"), date: v("date"), notes: v("notes"), updatedAt: serverTimestamp() };
      try {
        if (x) await updateDoc(doc(db, C.sch, x.id), data);
        else {
          const dup = S.schedules.find((y) => y.cls === data.cls && y.round === data.round);
          if (dup && !confirm(`${data.cls}반 ${data.round} 일정이 이미 있습니다 (${fmtDate(dup.date)}). 하나 더 추가할까요?`)) return;
          await addDoc(collection(db, C.sch), { ...data, statusOverride: "" });
        }
        dlg.close();
      } catch (e) { alert(`저장하지 못했습니다 (${e.code || e.message})`); }
    };
  }
  // 자동 편성 (원본 규칙: 같은 담임의 반은 묶고, A·B 조에 C 조를 120명 이내로 붙여 하루씩 배정)
  function autoDialog() {
    let plan = [];
    const b = openDlg(`<div class="tf-dlg-b"><h3>자동 편성</h3>
      <p class="muted" style="font-size:13px;margin:0">반 설정의 <b>담임·조(A/B/C)</b>를 기준으로 묶습니다. 같은 담임의 반은 한 묶음, A·B 묶음마다 C 묶음을 합계 120명 이내로 붙여 진행 요일에 하루씩 배정합니다.</p>
      <div class="tf-grid2"><label>시작일<input class="input" type="date" data-f="start"></label>
      <label>회차<select class="select" data-f="round"><option>1차</option><option>2차</option><option>3차</option></select></label></div>
      <div class="tf-lab">진행 요일<div class="tf-chips">${["일", "월", "화", "수", "목", "금", "토"].map((d, i) => `<label class="tf-chip"><input type="checkbox" value="${i}" ${i >= 1 && i <= 5 ? "checked" : ""}> ${d}</label>`).join("")}</div></div>
      <div class="toolbar" style="margin:0"><button class="btn btn-line" type="button" data-run>편성해 보기</button><span class="muted" data-amsg></span></div>
      <div data-res></div>
      <div class="toolbar" style="margin:0"><button class="btn" type="button" data-save hidden>스케줄 저장</button><button class="btn btn-line" type="button" data-close>닫기</button></div></div>`);
    const f = (k) => b.querySelector(`[data-f="${k}"]`);
    b.querySelector("[data-run]").onclick = () => {
      const start = f("start").value, days = [...b.querySelectorAll(".tf-chips input:checked")].map((c) => +c.value);
      if (!start) return (b.querySelector("[data-amsg]").textContent = "시작일을 고르세요.");
      if (!days.length) return (b.querySelector("[data-amsg]").textContent = "진행 요일을 고르세요.");
      const groups = {};
      for (const cls of classList()) {
        const info = clsInfo(cls), k = info.teacher || cls;
        const g = (groups[k] ||= { cls: [], category: info.category || "", count: 0 });
        g.cls.push(cls); g.count += students().filter((s) => s.cls === cls && !isOut(s)).length;
        if (!g.category) g.category = info.category || "";
      }
      const gs = Object.values(groups), cat = (c) => gs.filter((g) => g.category === c);
      const slots = [], usedC = new Set();
      for (const g of [...cat("A"), ...cat("B")]) {
        const slot = { groups: [g], total: g.count };
        const c = cat("C").find((x) => !usedC.has(x) && slot.total + x.count <= 120);
        if (c) { slot.groups.push(c); slot.total += c.count; usedC.add(c); }
        slots.push(slot);
      }
      cat("C").filter((g) => !usedC.has(g)).forEach((g) => slots.push({ groups: [g], total: g.count }));
      gs.filter((g) => !["A", "B", "C"].includes(g.category)).forEach((g) => slots.push({ groups: [g], total: g.count }));
      const next = (from) => { const m = from.match(/^(\d{4})-(\d{2})-(\d{2})/); const d = new Date(+m[1], m[2] - 1, +m[3]); for (let i = 0; i < 14; i++) { d.setDate(d.getDate() + 1); if (days.includes(d.getDay())) return ymd(d); } return from; };
      let cur = start;
      plan = slots.map((s, i) => { if (i > 0) cur = next(cur); return { ...s, date: cur }; });
      b.querySelector("[data-res]").innerHTML = plan.map((p, i) => `<div style="display:flex;gap:var(--s2);align-items:center;padding:6px 0;border-top:1px dashed var(--line)">
        <input class="input" type="date" value="${p.date}" data-pd="${i}" style="width:160px">
        <span style="flex:1">${p.groups.map((g) => `<span class="badge">${esc(g.cls.join("·"))}반</span>`).join(" ")} <span class="badge next">${esc([...new Set(p.groups.map((g) => g.category || "?"))].join("+"))}</span></span><b>${p.total}명</b></div>`).join("");
      b.querySelectorAll("[data-pd]").forEach((x) => x.onchange = () => { plan[+x.dataset.pd].date = x.value; });
      b.querySelector("[data-save]").hidden = !plan.length;
    };
    b.querySelector("[data-save]").onclick = async () => {
      const round = f("round").value, batch = writeBatch(db);
      let n = 0;
      for (const p of plan) for (const g of p.groups) for (const cls of g.cls) {
        const ex = S.schedules.find((x) => x.cls === cls && x.round === round);
        const data = { cls, round, date: p.date, notes: "", updatedAt: serverTimestamp() };
        if (ex) batch.update(doc(db, C.sch, ex.id), data); else batch.set(doc(collection(db, C.sch)), { ...data, statusOverride: "" });
        n++;
      }
      try { await batch.commit(); dlg.close(); msg(`${n}개 반 ${round} 스케줄을 저장했습니다.`); } catch (e) { alert(`저장하지 못했습니다 (${e.code || e.message})`); }
    };
  }

  // ══ 수능 원서접수 ══
  function snSortList(list) {
    const k = st.snSort, dir = st.snAsc ? 1 : -1;
    if (!k) return list.sort((a, b) => (transferDone(a.id) ? 0 : 1) - (transferDone(b.id) ? 0 : 1) || byKo(a.cls, b.cls) || byKo(a.name, b.name));
    const val = (s) => { const r = rec(s.id); switch (k) { case "id": return s.id; case "name": return s.name; case "gender": return s.gender; case "cls": return s.cls;
      case "transfer": return transferDone(s.id) ? "1" : "0"; case "vehicle": return r.vehicle || "\uFFFF"; case "time": return vTime(r.vehicle);
      default: return (r[k] || 0) >= 1 ? "1" : "0"; } };
    return list.sort((a, b) => byKo(val(a), val(b)) * dir || byKo(a.name, b.name));
  }
  PAGES.suneung = () => {
    if (!students().length) { body.innerHTML = noRoster(); return; }
    const list = snSortList(filtered(students()).filter((s) => !isOut(s)));
    const showCls = classList().length > 1;
    const vopts = vehicles().map((v) => v.vehicle);
    body.innerHTML = `<section class="card"><div class="card-body">
      <div class="filters tf-noprint">${classList().length > 1 ? chipsHtml() : ""}
        <input class="input" data-q placeholder="이름 또는 학번" value="${esc(st.q)}" style="width:180px"><span style="flex:1"></span>
        <button class="btn btn-line btn-sm" type="button" data-xls><i data-lucide="file-down"></i>엑셀</button>
        <button class="btn btn-line btn-sm" type="button" data-print><i data-lucide="printer"></i>인쇄</button></div>
      <p class="muted tf-noprint" style="font-size:12px;margin:var(--s2) 0 var(--s3)">전입여부는 학생 관리에서 <b>전입신고서·신분증이 모두 ✓✓</b>이거나 회차가 <b>개별완료</b>면 자동으로 ✓✓입니다. 온라인 접수를 체크하면 온라인X(응시원서·사진·수수료) 칸은 필요 없어 잠깁니다. 퇴소생은 빠집니다.${vopts.length ? "" : " <b>차량 목록이 아직 없습니다 — 명단·반·서류 설정에서 등록하세요.</b>"}</p>
      <div class="table-wrap" style="max-height:66vh;overflow:auto"><table class="table"><thead><tr>
        ${th("id", "학번", "snSort")}${th("name", "성명", "snSort")}${th("gender", "성별", "snSort")}${showCls ? th("cls", "반", "snSort") : ""}${th("transfer", "전입여부", "snSort")}
        ${SN5.map(([f, l]) => th(f, l, "snSort")).join("")}${th("vehicle", "차량", "snSort")}${th("time", "출발", "snSort")}<th class="left">비고</th><th>퇴소</th></tr></thead>
      <tbody>${list.map((s) => { const r = rec(s.id), online = (r.online || 0) >= 1;
        return `<tr><td>${esc(s.id)}</td><td class="left"><b>${esc(s.name)}</b></td><td>${esc(s.gender || "-")}</td>${showCls ? `<td>${esc(s.cls)}</td>` : ""}
          <td><span class="tf-tog ${transferDone(s.id) ? "s2" : ""}" style="display:inline-grid;place-items:center;cursor:default">${transferDone(s.id) ? "✓✓" : "−"}</span></td>
          ${SN5.map(([f, l]) => `<td>${togHtml(s, f, l, r[f], false, f === "offlineDocs" && online)}</td>`).join("")}
          <td><select class="tf-sel" data-veh data-id="${esc(s.id)}" style="max-width:220px"><option value="">미배정</option>${vopts.map((v) => `<option ${r.vehicle === v ? "selected" : ""}>${esc(v)}</option>`).join("")}${r.vehicle && !vopts.includes(r.vehicle) ? `<option selected>${esc(r.vehicle)}</option>` : ""}</select></td>
          <td>${vTime(r.vehicle) ? `<span class="badge tf-gold">${esc(vTime(r.vehicle))}</span>` : "<span class='muted'>−</span>"}</td>
          <td class="left"><input class="tf-note" data-note="snNotes" data-id="${esc(s.id)}" value="${esc(r.snNotes || "")}" placeholder="특이사항"></td>
          <td><button class="btn btn-line btn-sm" type="button" data-snout="${esc(s.id)}">퇴소</button></td></tr>`; }).join("") || `<tr><td colspan="16" class="muted">학생이 없습니다.</td></tr>`}</tbody></table></div>
    </div></section>`;
    $("[data-print]").onclick = () => window.print();
    body.querySelectorAll("[data-snout]").forEach((b) => b.onclick = async () => { const s = stuById(b.dataset.snout); if (s && confirm(`${s.name} 학생을 퇴소 처리할까요? (학생 관리의 퇴소 칸과 같습니다)`)) await saveRec(s, { withdrawn: true }).catch(() => {}); });
    $("[data-xls]").onclick = () => exportXlsx("수능원서접수", ["학번", "성명", "성별", "반", "전입여부", ...SN5.map(([, l]) => l), "차량", "출발시간", "비고"],
      list.map((s) => { const r = rec(s.id), o = (v) => ((v || 0) >= 1 ? "O" : ""); return [s.id, s.name, s.gender, s.cls, transferDone(s.id) ? "O" : "", ...SN5.map(([f]) => o(r[f])), r.vehicle || "", vTime(r.vehicle), r.snNotes || ""]; }));
  };

  // ══ 원서접수 차량 ══
  PAGES.vehicle = () => {
    const vs = vehicles();
    if (!vs.length) { body.innerHTML = `<div class="notice">차량 목록이 아직 없습니다.${staff ? " 명단·반·서류 설정 › 원서접수 차량에서 등록하세요." : ""}</div>`; return; }
    const act = students().filter((s) => !isOut(s));
    const cnt = {}; vs.forEach((v) => { cnt[v.vehicle] = 0; });
    act.forEach((s) => { const v = rec(s.id).vehicle; if (v && v in cnt) cnt[v]++; });
    const assigned = act.filter((s) => rec(s.id).vehicle).length;
    const cap = vs.reduce((a, v) => a + (+v.capacity || 0), 0);
    const byDate = {}; vs.forEach((v) => (byDate[v.date] ||= []).push(v));
    body.innerHTML = `<section class="card"><div class="card-body"><div class="tf-sum">
        <span>${staff ? "전체 재원생" : `${esc(myClasses.join("·"))}반 재원생`}<b class="tf-link" data-list="all">${act.length}명</b></span>
        <span>차량 배정<b class="tf-link" data-list="assigned">${assigned}명</b></span>
        <span>미배정<b class="tf-link" data-list="unassigned" style="color:var(--danger)">${act.length - assigned}명</b></span>
        ${staff ? `<span>전체 정원<b>${cap}명</b></span>` : ""}</div>
        <p class="muted" style="font-size:12px;margin:var(--s2) 0 0">숫자를 누르면 명단이 나옵니다.${staff ? "" : " 인원은 담당 반 학생만 셉니다."}</p></div></section>
      ${Object.entries(byDate).map(([d, list]) => `<section class="card"><div class="card-head"><h2>${esc(d)}</h2><span class="muted">${list.reduce((a, v) => a + cnt[v.vehicle], 0)}명 / ${list.reduce((a, v) => a + (+v.capacity || 0), 0)}명</span></div>
        <div class="card-body"><div class="table-wrap"><table class="table"><thead><tr><th>교시</th><th>출발</th><th class="left">차량</th><th>${staff ? "배정" : "우리 반"}</th><th>정원</th>${staff ? "<th>여유</th>" : ""}</tr></thead><tbody>
        ${list.map((v, i) => { const n = cnt[v.vehicle], rem = (+v.capacity || 0) - n, same = i && list[i - 1].period === v.period;
          return `<tr><td>${same ? "" : `<b>${esc(v.period)}</b>`}</td><td>${same ? "" : `<span class="badge tf-gold">${esc(v.time)}</span>`}</td><td class="left">${esc(v.vehicle)}</td>
            <td><b class="${n ? "tf-link" : ""}" data-list="veh" data-v="${esc(v.vehicle)}">${n}명</b></td><td>${esc(v.capacity)}명</td>${staff ? `<td style="color:${rem < 0 ? "var(--danger)" : "var(--ink-3)"}"><b>${rem >= 0 ? "+" : ""}${rem}명</b></td>` : ""}</tr>`; }).join("")}
        </tbody></table></div></div></section>`).join("")}`;
    body.querySelectorAll("[data-list]").forEach((b) => b.onclick = () => {
      const k = b.dataset.list; let l = act, title = "재원생";
      if (k === "assigned") { l = act.filter((s) => rec(s.id).vehicle); title = "차량 배정"; }
      if (k === "unassigned") { l = act.filter((s) => !rec(s.id).vehicle); title = "차량 미배정"; }
      if (k === "veh") { l = act.filter((s) => rec(s.id).vehicle === b.dataset.v); title = b.dataset.v; }
      if (!l.length) return;
      l = [...l].sort((a, c) => byKo(a.cls, c.cls) || byKo(a.name, c.name));
      openDlg(`<div class="tf-dlg-b"><h3>${esc(title)} (${l.length}명)</h3><div style="max-height:60vh;overflow:auto">${l.map((s) => `<div style="padding:6px 0;border-bottom:1px solid var(--line);display:flex;justify-content:space-between"><span><b>${esc(s.name)}</b> <span class="muted">${esc(s.id)} · ${esc(s.cls)}반</span></span><span class="muted" style="font-size:12px">${k === "veh" ? "" : esc(rec(s.id).vehicle || "")}</span></div>`).join("")}</div>
        <div class="toolbar" style="margin:0"><button class="btn btn-line" type="button" data-close>닫기</button></div></div>`);
    });
  };

  // ══ 전입신고 서류 ══
  PAGES.docs = () => {
    const d = S.meta.docs || {};
    const btn = (u, l) => (u ? `<a class="btn" href="${esc(driveDown(u))}" target="_blank" rel="noopener"><i data-lucide="download"></i>${l}</a>` : `<span class="btn btn-line" style="opacity:.5">${l} (미등록)</span>`);
    const pv = drivePreview(d.linkSample);
    body.innerHTML = `<section class="card"><div class="card-body">
        <div class="tf-docbtns">${btn(d.linkForm, "전입신고 서류")} ${btn(d.linkIns, "건강보험증 서류")}</div>
        ${staff ? `<p class="muted" style="font-size:12px;margin-top:var(--s3)">링크는 명단·반·서류 설정에서 바꿉니다. 구글 드라이브 공유가 '링크가 있는 모든 사용자'여야 담임이 받을 수 있습니다.</p>` : ""}
      </div></section>
      <section class="card"><div class="card-head"><h2>전입신고 작성 샘플</h2></div><div class="card-body">
        ${pv ? `<iframe class="tf-frame" src="${esc(pv)}" allow="autoplay" referrerpolicy="no-referrer"></iframe>` : `<p class="muted">등록된 샘플이 없습니다.</p>`}
      </div></section>`;
  };

  // ══ 설정 (교무) ══
  PAGES.settings = () => {
    const ro = S.meta.roster;
    const at = ro?.at?.toDate ? ro.at.toDate() : null;
    const d = S.meta.docs || {};
    const vs = vehicles();
    body.innerHTML = `
      <section class="card"><div class="card-head"><h2>학생 명단</h2></div><div class="card-body">
        <p class="muted" style="font-size:13px;line-height:1.7;margin:0 0 var(--s3)">정규 마스터(너구리굴)에서 학번·이름·성별·반·그룹·상태를 받아 <b>생활반(반+그룹, 예: M2)</b>별로 저장합니다. 반이 바뀐 학생은 새 반으로 옮겨지고, 서류 체크 기록은 학번 기준이라 그대로 따라갑니다.<br>
        마지막 불러오기: ${at ? `${at.toLocaleString("ko-KR")} · ${esc(ro.count)}명 · ${esc(ro.by || "")}${ro.tab ? ` · 탭 '${esc(ro.tab)}'` : ""}` : "<b>아직 없음</b>"}</p>
        <div class="toolbar" style="margin:0"><button class="btn" type="button" data-roster><i data-lucide="refresh-cw"></i>정규 마스터에서 명단 불러오기</button><span class="muted" data-rmsg>${esc(st.m.rmsg || "")}</span></div>
      </div></section>

      <section class="card"><div class="card-head"><h2>반 설정</h2><span class="muted" style="font-size:12px">자동 편성에 씀 · 담임 계정의 담당 반은 계정 관리에서</span></div><div class="card-body">
        ${classList().length ? `<div class="table-wrap"><table class="table"><thead><tr><th>반</th><th>학생 수</th><th class="left">담임 이름</th><th>조</th></tr></thead><tbody>
          ${classList().map((c) => `<tr><td><b>${esc(c)}</b></td><td>${students().filter((s) => s.cls === c && !isOut(s)).length}명</td>
            <td class="left"><input class="input" data-ct="${esc(c)}" value="${esc(clsInfo(c).teacher || "")}" style="width:160px;height:32px"></td>
            <td><select class="tf-sel" data-cc="${esc(c)}"><option value="">-</option>${["A", "B", "C"].map((v) => `<option ${clsInfo(c).category === v ? "selected" : ""}>${v}</option>`).join("")}</select></td></tr>`).join("")}
        </tbody></table></div>` : `<p class="muted">명단을 먼저 불러오세요.</p>`}
      </div></section>

      <section class="card"><div class="card-head"><h2>전입신고 서류 링크</h2></div><div class="card-body">
        <p class="muted" style="font-size:13px;margin:0 0 var(--s3)">구글 드라이브에서 파일 → 공유 → 링크 복사 후 붙여넣으세요. 공유는 '링크가 있는 모든 사용자'여야 합니다.</p>
        <div class="tf-grid2"><label>전입신고 서류<input class="input" data-dl="linkForm" value="${esc(d.linkForm || "")}" placeholder="https://drive.google.com/..."></label>
          <label>건강보험증 서류<input class="input" data-dl="linkIns" value="${esc(d.linkIns || "")}" placeholder="https://drive.google.com/..."></label>
          <label>작성 샘플 (미리보기)<input class="input" data-dl="linkSample" value="${esc(d.linkSample || "")}" placeholder="https://drive.google.com/..."></label></div>
        <div class="toolbar" style="margin:var(--s3) 0 0"><button class="btn" type="button" data-savedocs>링크 저장</button><span class="muted" data-dmsg>${esc(st.m.dmsg || "")}</span></div>
      </div></section>

      <section class="card"><div class="card-head"><h2>수능 원서접수 차량</h2><span class="muted" style="font-size:12px">해마다 바뀌면 여기서 고칩니다</span></div><div class="card-body">
        <div class="table-wrap"><table class="table"><thead><tr><th>날짜</th><th>교시</th><th>출발</th><th class="left">차량 이름 (배정 값)</th><th>정원</th><th></th></tr></thead><tbody data-vrows>
          ${vs.map((v, i) => vRow(v, i)).join("")}</tbody></table></div>
        <div class="toolbar" style="margin:var(--s3) 0 0"><button class="btn btn-line btn-sm" type="button" data-vadd>+ 차량 줄 추가</button><button class="btn btn-sm" type="button" data-vsave>차량 목록 저장</button><span class="muted" data-vmsg>${esc(st.m.vmsg || "")}</span></div>
        <hr style="border:0;border-top:1px solid var(--line);margin:var(--s5) 0">
        <b style="font-size:14px">배차 엑셀로 한 번에 넣기</b>
        <p class="muted" style="font-size:12px;margin:4px 0 var(--s2)">필수 열: <b>학번, 차량</b>. 차량 값은 위 목록의 차량 이름과 정확히 같아야 하고, 비어 있으면 미배정으로 바뀝니다. 다른 칸(서류·비고)은 건드리지 않습니다.</p>
        <div class="toolbar" style="margin:0"><input type="file" accept=".xlsx,.xls,.csv" data-vfile><span class="muted" data-vimsg>${esc(st.m.vimsg || "")}</span></div>
        <div data-vprev></div>
      </div></section>`;
    // 명단
    $("[data-roster]").onclick = rosterSync;
    // 반 설정 (바로 저장)
    body.querySelectorAll("[data-ct]").forEach((i) => i.onchange = () => saveCls(i.dataset.ct, { teacher: i.value.trim() }));
    body.querySelectorAll("[data-cc]").forEach((i) => i.onchange = () => saveCls(i.dataset.cc, { category: i.value }));
    // 서류 링크
    $("[data-savedocs]").onclick = async () => {
      const data = {}; body.querySelectorAll("[data-dl]").forEach((i) => { data[i.dataset.dl] = i.value.trim(); });
      const bad = Object.values(data).find((u) => u && !/^https:\/\//.test(u));
      if (bad) return setM("dmsg", "링크는 https:// 로 시작해야 합니다.");
      try { await setDoc(doc(db, C.meta, "docs"), { ...data, updatedBy: who(), updatedAt: serverTimestamp() }, { merge: true }); dirty = false; setM("dmsg", "저장했습니다."); }
      catch (e) { setM("dmsg", `저장 실패 (${e.code || e.message})`); }
    };
    // 차량 목록
    $("[data-vadd]").onclick = () => { const tb = $("[data-vrows]"); tb.insertAdjacentHTML("beforeend", vRow({}, tb.children.length)); };
    $("[data-vsave]").onclick = async () => {
      const list = [...body.querySelectorAll("[data-vrows] tr")].map((tr) => {
        const g = (k) => tr.querySelector(`[data-v="${k}"]`).value.trim();
        return { date: g("date"), period: g("period"), time: g("time"), vehicle: g("vehicle"), capacity: Number(g("capacity")) || 0 };
      }).filter((v) => v.vehicle);
      const names = list.map((v) => v.vehicle);
      if (new Set(names).size !== names.length) return setM("vmsg", "차량 이름이 겹칩니다. 이름은 서로 달라야 합니다.");
      try { await setDoc(doc(db, C.meta, "vehicles"), { list, updatedBy: who(), updatedAt: serverTimestamp() }); dirty = false; setM("vmsg", `${list.length}대 저장했습니다.`); }
      catch (e) { setM("vmsg", `저장 실패 (${e.code || e.message})`); }
    };
    $("[data-vfile]").onchange = (e) => vehicleImport(e.target.files[0]);
    // 차량 표·서류 링크를 고치는 중에는 다른 사람의 변경으로 다시 그리지 않음 (저장하면 풀림)
    body.querySelectorAll("[data-vrows], [data-dl]").forEach((x) => x.addEventListener("input", () => { dirty = true; }));
    $("[data-vadd]").addEventListener("click", () => { dirty = true; });
  };
  const vRow = (v, i) => `<tr><td><input class="input" data-v="date" value="${esc(v.date || "")}" placeholder="8월 24일(월)" style="width:130px;height:32px"></td>
    <td><input class="input" data-v="period" value="${esc(v.period || "")}" placeholder="2교시" style="width:80px;height:32px"></td>
    <td><input class="input" data-v="time" value="${esc(v.time || "")}" placeholder="08:30" style="width:80px;height:32px"></td>
    <td class="left"><input class="input" data-v="vehicle" value="${esc(v.vehicle || "")}" placeholder="①_24일(월)_2교시_1호차" style="width:260px;height:32px"></td>
    <td><input class="input" data-v="capacity" type="number" value="${esc(v.capacity ?? "")}" style="width:70px;height:32px"></td>
    <td><button class="btn btn-line btn-sm" type="button" data-vdel>삭제</button></td></tr>`;
  async function saveCls(cls, data) {
    try { await setDoc(doc(db, C.meta, "classes"), { list: { [cls]: { ...clsInfo(cls), ...data } }, updatedBy: who(), updatedAt: serverTimestamp() }, { merge: true }); msg(`${cls}반 설정을 저장했습니다.`); }
    catch (e) { msg(`저장 실패 (${e.code || e.message})`, true); }
  }
  async function rosterSync() {
    const b = $("[data-roster]"), m = { set textContent(t) { setM("rmsg", t); } };
    if (!ACCESS_REQUEST_URL) { m.textContent = "너구리굴 주소(ACCESS_REQUEST_URL)가 설정돼 있지 않습니다."; return; }
    b.disabled = true; m.textContent = "정규 마스터를 읽는 중…";
    try {
      const idToken = await ctx.auth.currentUser.getIdToken();
      const r = await (await fetch(ACCESS_REQUEST_URL, { method: "POST", body: JSON.stringify({ idToken, action: "transferRoster" }) })).json();
      if (!r.ok) throw new Error(r.error || "실패");
      const byCls = new Map();
      for (const x of r.students || []) {
        // 반 단위는 생활반 = 반 + 그룹 (예: 반 M · 그룹 2 → M2). 그룹이 비어 있으면 반 그대로
        const big = String(x.cls || "").trim(), grp = String(x.group || "").trim();
        const cls = big ? big + grp : "미배정";
        if (!byCls.has(cls)) byCls.set(cls, []);
        byCls.get(cls).push({ id: String(x.studentId), name: x.name || "", gender: x.gender || "", status: x.status || "" });
      }
      if (!byCls.size) throw new Error("명단이 비어 있습니다");
      if (byCls.has("미배정") && !confirm(`반이 비어 있는 학생 ${byCls.get("미배정").length}명은 '미배정' 반으로 저장합니다. 계속할까요?`)) { b.disabled = false; m.textContent = ""; return; }
      const batch = writeBatch(db);
      for (const [cls, list] of byCls) {
        if (cls.includes("/")) throw new Error(`반 이름에 '/'가 들어 있습니다: ${cls}`);
        batch.set(doc(db, C.roster, cls), { cls, students: list.sort((a, c) => byKo(a.name, c.name)), at: serverTimestamp() });
      }
      const gone = [...S.roster.keys()].filter((c) => !byCls.has(c));
      gone.forEach((c) => batch.delete(doc(db, C.roster, c)));
      batch.set(doc(db, C.meta, "roster"), { at: serverTimestamp(), tab: r.tab || "", count: (r.students || []).length, by: who() });
      await batch.commit();
      m.textContent = `완료: ${byCls.size}개 반 · ${(r.students || []).length}명${gone.length ? ` · 없어진 반 ${gone.join(", ")} 정리` : ""}`;
    } catch (e) { m.textContent = `불러오지 못했습니다: ${e.message || e}`; }
    b.disabled = false;
  }
  async function vehicleImport(file) {
    const pv = $("[data-vprev]"), m = { set textContent(t) { setM("vimsg", t); } };
    if (!file) return;
    try { await loadScript("XLSX", XLSX_URL); } catch (e) { m.textContent = e.message; return; }
    const wb = window.XLSX.read(await file.arrayBuffer(), { type: "array" });
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
    if (!rows.length || !("학번" in rows[0]) || !("차량" in rows[0])) { m.textContent = "첫 시트에 '학번'·'차량' 열이 있어야 합니다."; return; }
    const names = new Set(vehicles().map((v) => v.vehicle)), all = students();
    const items = rows.map((r) => {
      const id = String(r["학번"]).trim().replace(/\.0$/, ""), v = String(r["차량"]).trim(), s = all.find((x) => x.id === id);
      return { id, v, s, state: !s ? "학생 없음" : v && !names.has(v) ? "차량 이름 불일치" : "ok" };
    }).filter((x) => x.id);
    const ok = items.filter((x) => x.state === "ok");
    dirty = true;   // 미리보기를 보는 동안 다시 그리지 않음
    pv.innerHTML = `<p style="font-size:13px;margin:var(--s3) 0">반영 가능 <b>${ok.length}건</b> · 학생 없음 ${items.filter((x) => x.state === "학생 없음").length} · 차량 이름 불일치 ${items.filter((x) => x.state === "차량 이름 불일치").length}</p>
      <div class="table-wrap" style="max-height:40vh;overflow:auto"><table class="table"><thead><tr><th>학번</th><th>이름</th><th class="left">차량</th><th>상태</th></tr></thead><tbody>
      ${items.map((x) => `<tr><td>${esc(x.id)}</td><td>${esc(x.s?.name || "-")}</td><td class="left">${esc(x.v || "미배정")}</td><td>${x.state === "ok" ? '<span class="badge done">반영</span>' : `<span class="badge tf-red">${x.state}</span>`}</td></tr>`).join("")}</tbody></table></div>
      ${ok.length ? `<div class="toolbar" style="margin:var(--s3) 0 0"><button class="btn" type="button" data-vcommit>배차 ${ok.length}건 반영</button></div>` : ""}`;
    const c = pv.querySelector("[data-vcommit]");
    if (c) c.onclick = async () => {
      c.disabled = true;
      try {
        for (let i = 0; i < ok.length; i += 400) {
          const batch = writeBatch(db);
          ok.slice(i, i + 400).forEach((x) => batch.set(doc(db, C.rec, x.id), { vehicle: x.v, cls: x.s.cls, updatedBy: who(), updatedAt: serverTimestamp() }, { merge: true }));
          await batch.commit();
        }
        m.textContent = `배차 ${ok.length}건을 반영했습니다.`; pv.innerHTML = ""; dirty = false; render();
      } catch (e) { m.textContent = `반영 실패 (${e.code || e.message})`; c.disabled = false; }
    };
  }

  async function exportXlsx(name, head, rows) {
    try { await loadScript("XLSX", XLSX_URL); } catch (e) { return msg(e.message, true); }
    const ws = window.XLSX.utils.aoa_to_sheet([head, ...rows]);
    const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, name);
    window.XLSX.writeFile(wb, `QUETTA_${name}_${ymd(new Date()).replace(/-/g, "")}.xlsx`);
  }

  render();
}
