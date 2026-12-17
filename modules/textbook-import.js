// 교재 입고 › 원본 데이터 가져오기 (관리자)
// 원본 「교재 입고 확인」의 실시간 DB(quetta-textbook)를 "읽기만" 해서
//   ① JSON 백업 → ② QSA Firestore 로 복사합니다.
//   textbooks → textbook_items (문서 ID 그대로: 신청ID_반코드) / manualEntries → textbook_manual / dsaConfig → textbook_meta/dsaConfig
//   inv_textbook_stocklog → textbook_stocklog (입출고 기록: type in=재고 입고, out=학생 배부. 문서 ID 그대로)
// 원본에는 어떤 쓰기·삭제도 하지 않습니다 (이 파일에 원본 쓰기 코드가 없음).
import { getDatabase, ref, get } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import {
  collection, doc, getDoc, setDoc, writeBatch, getCountFromServer, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getLinkedApp } from "../core/firebase.js";
import { bumpItemsVersion } from "../core/tb-items.js";

const PARTS = [
  { src: "textbooks", dst: "textbook_items", label: "교재 목록·입고 확인" },
  { src: "manualEntries", dst: "textbook_manual", label: "수기 입력" },
  { src: "inv_textbook_stocklog", dst: "textbook_stocklog", label: "입출고 기록 (학생별 배부·재고 입고)" },
];
const KNOWN = ["textbooks", "manualEntries", "dsaConfig", "inv_textbook_stocklog"];
const META = ["qsa_meta", "textbook_import"];
const BATCH_DOCS = 400;
const BATCH_BYTES = 4 * 1024 * 1024;
const utf8Bytes = (o) => new TextEncoder().encode(JSON.stringify(o)).length;
const okId = (id) => id && !id.includes("/") && id !== "." && id !== ".." && !/^__.*__$/.test(id);

export async function mount(el, ctx) {
  const { db } = ctx;
  let source = null;   // { textbooks: {id: data}, manualEntries: {...}, dsaConfig: {...} }
  let backedUp = false;

  el.innerHTML = `
    <section class="card">
      <div class="card-head dark"><h2>교재 입고 원본 데이터 가져오기</h2></div>
      <div class="card-body">
        <p class="muted" style="color:var(--ink-2);line-height:1.7">원본 교재 입고 확인 앱의 교재 목록·입고 확인 기록·수기 입력·DSA 업로드일·입출고 기록(학생별 배부)을 QSA로 <b>복사</b>합니다. 원본은 읽기만 합니다.<br>
          순서: <b>① 원본 불러오기 → ② 백업 받기 → ③ QSA로 복사</b>. 다시 복사하면 같은 문서를 원본 내용으로 덮어씁니다.</p>
      </div>
    </section>
    <section class="card">
      <div class="card-head"><h2>진행</h2></div>
      <div class="card-body">
        <div class="toolbar">
          <button class="btn" data-act="load"><i data-lucide="download-cloud"></i>① 원본 불러오기</button>
          <button class="btn btn-line" data-act="backup" disabled><i data-lucide="file-down"></i>② 백업 받기 (JSON)</button>
          <button class="btn" data-act="copy" disabled><i data-lucide="copy"></i>③ QSA로 복사</button>
        </div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th class="left">항목</th><th>원본</th><th>QSA</th><th>상태</th></tr></thead><tbody data-rows></tbody>
        </table></div>
        <p class="muted" data-log style="margin-top:var(--s4)"></p>
      </div>
    </section>
    <section class="card">
      <div class="card-head"><h2>마지막 복사 기록</h2></div>
      <div class="card-body"><p class="muted" data-meta>불러오는 중…</p></div>
    </section>`;
  window.lucide?.createIcons();

  const $ = (s) => el.querySelector(s);
  const btn = (a) => el.querySelector(`[data-act="${a}"]`);
  const log = (m, err = false) => { const p = $("[data-log]"); p.textContent = m; p.style.color = err ? "var(--danger)" : ""; };

  async function qsaCounts() {
    const out = {};
    for (const p of PARTS) out[p.dst] = (await getCountFromServer(collection(db, p.dst))).data().count;
    return out;
  }
  function renderRows(counts = {}, states = {}) {
    const tb = $("[data-rows]"); tb.replaceChildren();
    for (const p of PARTS) {
      const n = source ? Object.keys(source[p.src] || {}).length : "-";
      const st = states[p.dst] || (source ? "불러옴" : "대기");
      const tr = document.createElement("tr");
      tr.innerHTML = `<td class="left"></td><td></td><td></td><td><span class="badge ${st === "일치" ? "done" : st === "불러옴" ? "next" : ""}"></span></td>`;
      tr.children[0].textContent = `${p.label} (${p.dst})`;
      tr.children[1].textContent = n;
      tr.children[2].textContent = counts[p.dst] ?? "-";
      tr.querySelector(".badge").textContent = st;
      tb.append(tr);
    }
  }
  async function showMeta() {
    try {
      const m = (await getDoc(doc(db, ...META))).data();
      $("[data-meta]").textContent = m?.copiedAt
        ? `${m.copiedAt.toDate().toLocaleString("ko-KR")} · ${m.by} · ${Object.entries(m.counts || {}).map(([k, v]) => `${k} ${v}건`).join(", ")}`
        : "아직 복사한 기록이 없습니다.";
    } catch (e) { $("[data-meta]").textContent = `기록을 읽지 못했습니다 (${e.code}). 보안 규칙을 확인하세요.`; }
  }

  btn("load").addEventListener("click", async () => {
    btn("load").disabled = true; log("원본에 접속하는 중…");
    try {
      const rdb = getDatabase(getLinkedApp("textbook"));
      source = {};
      for (const k of KNOWN) {
        log(`${k} 읽는 중…`);
        source[k] = (await get(ref(rdb, k))).val() || {};
      }
      const bad = Object.keys(source.textbooks).filter((id) => !okId(id));
      // 원본 맨 위에 모르는 항목이 더 있는지 (이름만 확인, 옮기지는 않음)
      let others = [];
      try {
        const url = getLinkedApp("textbook").options.databaseURL;
        const top = await (await fetch(`${url}/.json?shallow=true`)).json();
        if (top && typeof top === "object" && !top.error) others = Object.keys(top).filter((k) => !KNOWN.includes(k));
      } catch (e) { /* 확인 못 해도 진행 */ }
      backedUp = false;
      renderRows(await qsaCounts().catch(() => ({})));
      btn("backup").disabled = false; btn("copy").disabled = true;
      log(`원본을 불러왔습니다 (교재 ${Object.keys(source.textbooks).length}건, 입출고 기록 ${Object.keys(source.inv_textbook_stocklog).length}건${bad.length ? `, 옮길 수 없는 키 ${bad.length}건: ${bad.slice(0, 5).join(", ")}` : ""}). 다음으로 백업을 받아주세요.`
        + (others.length ? ` ※ 원본에 옮기지 않는 항목이 더 있습니다: ${others.join(", ")} — 필요하면 교무에 알려주세요.` : ""), !!bad.length);
    } catch (e) {
      console.error(e); log(`원본을 불러오지 못했습니다 (${e.code || e.message}).`, true);
    } finally { btn("load").disabled = false; }
  });

  btn("backup").addEventListener("click", () => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    const blob = new Blob([JSON.stringify({ project: "quetta-textbook", exportedAt: new Date().toISOString(), source }, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `교재입고_원본백업_${stamp}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    backedUp = true; btn("copy").disabled = false;
    log("백업 파일을 내려받았습니다. 저장됐는지 확인한 뒤 복사를 진행하세요.");
  });

  btn("copy").addEventListener("click", async () => {
    if (!source || !backedUp) return;
    const total = PARTS.reduce((n, p) => n + Object.keys(source[p.src] || {}).length, 0);
    if (!confirm(`QSA에 ${total}건을 복사합니다.\n같은 문서가 있으면 원본 내용으로 덮어씁니다. (원본은 바뀌지 않습니다)\n진행할까요?`)) return;
    btn("copy").disabled = true; btn("load").disabled = true;
    try {
      let batch = writeBatch(db), ops = 0, bytes = 0, done = 0, pending = [];
      const flush = async () => {
        if (!ops) return;
        try { await batch.commit(); }
        catch (e) { for (const [r, d, l] of pending) { try { await setDoc(r, d); } catch (e2) { throw new Error(`${l} — ${e2.code || e2.message}`); } } }
        batch = writeBatch(db); ops = 0; bytes = 0; pending = [];
      };
      for (const p of PARTS) {
        for (const [id, data] of Object.entries(source[p.src] || {})) {
          if (!okId(id) || !data || typeof data !== "object") continue;
          const size = utf8Bytes(data);
          if (ops >= BATCH_DOCS || bytes + size > BATCH_BYTES) await flush();
          const r = doc(db, p.dst, id);
          batch.set(r, data); pending.push([r, data, `${p.src}/${id}`]);
          ops++; bytes += size; done++;
          if (done % 100 === 0) log(`복사 중… ${done} / ${total}`);
        }
      }
      await flush();
      if (source.dsaConfig && Object.keys(source.dsaConfig).length) await setDoc(doc(db, "textbook_meta", "dsaConfig"), source.dsaConfig, { merge: true });
      const counts = await qsaCounts();
      const states = {};
      for (const p of PARTS) states[p.dst] = counts[p.dst] >= Object.keys(source[p.src] || {}).filter(okId).length ? "일치" : "확인 필요";
      renderRows(counts, states);
      await setDoc(doc(db, ...META), { copiedAt: serverTimestamp(), by: ctx.profile.email,
        counts: Object.fromEntries(PARTS.map((p) => [p.dst, Object.keys(source[p.src] || {}).length])) });
      await showMeta();
      await bumpItemsVersion(db);   // 교재 화면들이 저장본 대신 새로 읽도록
      log(Object.values(states).every((s) => s === "일치") ? `복사 완료 (${done}건).` : "복사는 끝났지만 수가 다른 항목이 있습니다. 표를 확인하세요.", Object.values(states).some((s) => s !== "일치"));
    } catch (e) {
      console.error(e); log(`복사 중 오류가 났습니다 (${e.code || e.message}). 다시 복사하면 덮어써집니다.`, true);
      btn("copy").disabled = false;
    } finally { btn("load").disabled = false; }
  });

  renderRows();
  showMeta();
}
