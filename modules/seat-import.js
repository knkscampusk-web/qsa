// 모의고사 좌석 › 원본 데이터 가져오기
// 원본(quetta-seating) v2 의 좌석 데이터와 승인 사용자 목록을 "읽기만" 해서
//   ① JSON 백업 → ② QSA 로 복사 (quetta_v2 → seat_v2, quetta_v2_snapshots → seat_v2_snapshots, quetta_logs → seat_logs)
//   ③ 사용자 QSA 계정 등록 · 원본 역할(관리자/담임)을 seat_users 에 저장
// 원본에는 어떤 쓰기·삭제도 하지 않습니다.
import { getAuth, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { linkSignIn } from "../core/auth.js";
import {
  getFirestore, collection, getDocs, doc, getDoc, setDoc, writeBatch,
  getCountFromServer, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getLinkedApp } from "../core/firebase.js";

// 옮길 컬렉션. 팀 비밀번호 해시(config/gate)는 QSA 에서 쓰지 않으므로 복사하지 않습니다.
// 원본 → QSA 이름 (원본 'quetta/state' 문서는 QSA 'seat_state/current' 로)
const COLLECTIONS = ["quetta_v2", "quetta_v2_snapshots", "quetta_logs"];
const RENAME = { quetta_v2: "seat_v2", quetta_v2_snapshots: "seat_v2_snapshots", quetta_logs: "seat_logs" };
const DOC_RENAME = {};   // quetta_v2/state → seat_v2/state (같은 문서 ID)
const SKIP = {};
const META = ["qsa_meta", "seat_import"];

// 배치 한도: 문서 400개 또는 약 8MB 단위로 나눠 씁니다.
const BATCH_DOCS = 400;
// 한 번에 보내는 양은 Firestore 한도(10MB)보다 넉넉히 작게. 한글은 글자당 3바이트라 바이트로 잽니다.
const BATCH_BYTES = 4 * 1024 * 1024;
const utf8Bytes = (o) => new TextEncoder().encode(JSON.stringify(o)).length;

export async function mount(el, ctx) {
  const { db, user } = ctx;
  let source = null;   // { name: [{id, data}] }
  let backedUp = false;
  let srcAuth = null;

  el.innerHTML = `
    <section class="card">
      <div class="card-head dark"><h2>모의고사 좌석 원본 데이터 가져오기</h2></div>
      <div class="card-body">
        <p class="muted" style="color:var(--ink-2);line-height:1.7">원본 좌석배치(v2)의 좌석·모의고사 명단·지난 배치·작업 기록을 QSA로 복사하고, 승인 사용자와 역할(관리자·담임)을 옮깁니다. 원본은 읽기만 합니다.<br>
          순서: <b>① 원본 불러오기 → ② 백업 받기 → ③ QSA로 복사</b> → 아래에서 사용자 등록·역할 저장.</p>
        <p hidden>
          기존 좌석배치 앱의 강의실·배치·지난 배치·작업 기록을 QSA로 <b>복사</b>합니다. 원본 앱에서 승인된 계정(QSA와 같은 Google 계정)으로 연결합니다. 원본은 읽기만 하며, 원본 데이터와 기존 앱은 그대로 남습니다.<br>
          순서: <b>① 원본 불러오기 → ② 백업 받기 → ③ QSA로 복사</b>. 백업을 받아야 복사 버튼이 열립니다.
        </p>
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
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th class="left">컬렉션</th><th>원본 문서 수</th><th>QSA 문서 수</th><th>상태</th></tr></thead>
            <tbody data-rows></tbody>
          </table>
        </div>
        <p class="muted" data-log style="margin-top:var(--s4)"></p>
      </div>
    </section>

    <section class="card" data-users hidden>
      <div class="card-head"><h2>원본의 승인 사용자</h2></div>
      <div class="card-body">
        <p class="muted" style="margin-bottom:var(--s3)"></p>
        <div class="toolbar" style="margin-bottom:var(--s3)">
          <label style="display:flex;gap:6px;align-items:center;font-size:13px"><input type="checkbox" data-all> 등록 가능한 사람 전체 선택</label>
          <button class="btn" type="button" data-register>선택한 사람 등록 (모의고사 좌석 권한)</button>
          <button class="btn btn-line" type="button" data-roles>원본 역할 저장 (관리자·담임, 전체)</button>
          <span class="muted" data-reg-msg style="font-size:13px"></span>
        </div>
        <div class="table-wrap"><table class="table"><thead><tr><th style="width:44px">선택</th><th>소속</th><th>이름</th><th class="left">이메일</th><th>원본 역할</th><th>QSA 계정</th></tr></thead><tbody></tbody></table></div>
      </div>
    </section>

    <section class="card">
      <div class="card-head"><h2>마지막 복사 기록</h2></div>
      <div class="card-body"><p class="muted" data-meta>불러오는 중…</p></div>
    </section>`;
  window.lucide?.createIcons();

  const $ = (s) => el.querySelector(s);
  const btn = (a) => el.querySelector(`[data-act="${a}"]`);
  const log = (msg, isErr = false) => {
    const p = $("[data-log]");
    p.textContent = msg;
    p.style.color = isErr ? "var(--danger)" : "";
  };

  // ── 원본 승인 사용자 → QSA 계정 한 번에 등록 ──
  let approvedUsers = [];
  let qsaAccounts = new Map();
  const usersBox = () => el.querySelector("[data-users]");
  const regMsg = (t, err = false) => { const m = el.querySelector("[data-reg-msg]"); m.textContent = t; m.style.color = err ? "var(--danger)" : ""; };

  function statusOf(email) {
    if (email === ctx.profile.email) return { label: "본인", can: false };
    const a = qsaAccounts.get(email);
    if (!a) return { label: "없음 → 새로 등록", can: true, mode: "new" };
    if (a.role === "admin") return { label: "관리자(이미 전체 권한)", can: false };
    if ((a.menus || []).includes("seating")) return { label: "등록됨(좌석 권한 있음)", can: false };
    return { label: "있음 → 좌석 권한 추가", can: true, mode: "add" };
  }

  async function renderUsers() {
    const snap = await getDocs(collection(db, "qsa_admins"));
    qsaAccounts = new Map(snap.docs.map((d) => [d.id, d.data()]));
    const box = usersBox();
    box.hidden = false;
    const list = approvedUsers.slice().sort((x, y) => (x.affiliation || "").localeCompare(y.affiliation || "", "ko") || (x.realname || x.name || "").localeCompare(y.realname || y.name || "", "ko"));
    const canCount = list.filter((u) => statusOf(u.email.toLowerCase()).can).length;
    box.querySelector("p").textContent = `원본 승인 사용자 ${list.length}명 · 등록 가능 ${canCount}명. 이번 시즌에 실제로 좌석을 편집할 사람만 골라 등록하세요.`;
    const tb = box.querySelector("tbody");
    tb.replaceChildren();
    for (const u of list) {
      const email = u.email.toLowerCase();
      const st = statusOf(email);
      const tr = document.createElement("tr");
      tr.innerHTML = "<td><input type='checkbox'></td><td></td><td></td><td class='left'></td><td></td><td><span class='badge'></span></td>";
      const cb = tr.querySelector("input");
      cb.disabled = !st.can;
      cb.dataset.email = email;
      cb.dataset.name = (u.realname || u.name || email.split("@")[0]).slice(0, 50);
      cb.dataset.dept = (u.affiliation || "시감").slice(0, 30);
      cb.dataset.mode = st.mode || "";
      tr.children[1].textContent = u.affiliation || "-";
      tr.children[2].textContent = u.realname || u.name || "-";
      tr.children[3].textContent = email;
      tr.children[4].textContent = u.role === "admin" ? "관리자" : "담임";
      const b = tr.querySelector(".badge");
      b.textContent = st.label;
      if (st.mode === "new") b.classList.add("next");
      if (!st.can) b.classList.add("done");
      tb.append(tr);
    }
  }

  // ── 원본 역할(관리자/담임) → QSA seat_users/{이메일} ──
  //  모의고사 좌석 화면은 이 역할로 관리자 메뉴·담임 마감 제한을 정합니다. 원본은 읽기만 합니다.
  el.addEventListener("click", async (ev) => {
    const b = ev.target.closest("[data-roles]");
    if (!b) return;
    if (!approvedUsers.length) return regMsg("먼저 ① 원본 불러오기를 해주세요.", true);
    const nAdmin = approvedUsers.filter((u) => u.role === "admin").length;
    if (!confirm(`원본 승인 사용자 ${approvedUsers.length}명의 역할을 QSA에 저장합니다.\n· 관리자 ${nAdmin}명 · 담임 ${approvedUsers.length - nAdmin}명\n이미 저장된 사람은 원본 역할로 덮어씁니다. 진행할까요?`)) return;
    b.disabled = true;
    let ok = 0; const fail = [];
    for (const u of approvedUsers) {
      const email = u.email.toLowerCase();
      try {
        await setDoc(doc(db, "seat_users", email), {
          email, name: u.name || "", realname: u.realname || "", affiliation: u.affiliation || "",
          role: u.role === "admin" ? "admin" : "teacher", approved: true,
          importedAt: serverTimestamp(), importedBy: ctx.profile.email,
        });
        ok++;
      } catch (e) { fail.push(`${email}(${e.code || e.message})`); }
    }
    b.disabled = false;
    regMsg(fail.length ? `역할 ${ok}명 저장, 실패 ${fail.length}명: ${fail.join(", ")}` : `역할 ${ok}명 저장했습니다.`, !!fail.length);
  });

  el.addEventListener("change", (ev) => {
    if (!ev.target.matches("[data-all]")) return;
    el.querySelectorAll("[data-users] tbody input:not(:disabled)").forEach((c) => { c.checked = ev.target.checked; });
  });

  el.addEventListener("click", async (ev) => {
    if (!ev.target.closest("[data-register]")) return;
    const picked = [...el.querySelectorAll("[data-users] tbody input:checked")];
    if (!picked.length) return regMsg("등록할 사람을 체크해 주세요.", true);
    const nNew = picked.filter((c) => c.dataset.mode === "new").length;
    const nAdd = picked.length - nNew;
    if (!confirm(`${picked.length}명을 처리합니다.\n· 새 계정(일반, 모의고사 좌석만): ${nNew}명\n· 기존 계정에 모의고사 좌석 권한 추가: ${nAdd}명\n진행할까요?`)) return;
    const btn = ev.target.closest("[data-register]");
    btn.disabled = true;
    let ok = 0; const fail = [];
    for (const c of picked) {
      const email = c.dataset.email;
      try {
        const cur = qsaAccounts.get(email);
        const data = cur
          ? { name: cur.name || c.dataset.name, dept: cur.dept || c.dataset.dept, role: cur.role === "admin" ? "admin" : "member",
              menus: [...new Set([...(cur.menus || []), "seating"])] }
          : { name: c.dataset.name, dept: c.dataset.dept, role: "member", menus: ["seating"] };
        await setDoc(doc(db, "qsa_admins", email), { ...data, updatedAt: serverTimestamp(), updatedBy: ctx.profile.email });
        ok++;
      } catch (e) { fail.push(`${email}(${e.code || e.message})`); }
    }
    btn.disabled = false;
    regMsg(fail.length ? `${ok}명 완료, 실패 ${fail.length}명: ${fail.join(", ")}` : `${ok}명 처리했습니다. 새 계정은 모의고사 좌석만, 기존 계정은 원래 메뉴에 모의고사 좌석이 더해집니다.`, fail.length > 0);
    await renderUsers();
  });

  function renderRows(qsaCounts = {}, states = {}) {
    const tb = $("[data-rows]");
    tb.replaceChildren();
    for (const name of COLLECTIONS) {
      const tr = document.createElement("tr");
      const srcN = source ? source[name].length : "-";
      const qsaN = qsaCounts[name] ?? "-";
      const st = states[name] || (source ? "불러옴" : "대기");
      const cls = st === "일치" ? "done" : st === "불러옴" ? "next" : "";
      tr.innerHTML = `<td class="left"></td><td></td><td></td><td><span class="badge ${cls}"></span></td>`;
      tr.children[0].textContent = name;
      tr.children[1].textContent = srcN;
      tr.children[2].textContent = qsaN;
      tr.querySelector(".badge").textContent = st;
      tb.append(tr);
    }
  }

  async function qsaCounts() {
    const out = {};
    for (const name of COLLECTIONS) {
      out[name] = (await getCountFromServer(collection(db, RENAME[name] || name))).data().count;
    }
    return out;
  }

  async function showMeta() {
    try {
      const s = await getDoc(doc(db, ...META));
      const m = s.data();
      $("[data-meta]").textContent = m?.copiedAt
        ? `${m.copiedAt.toDate().toLocaleString("ko-KR")} · ${m.by} · ${Object.entries(m.counts || {}).map(([k, v]) => `${k} ${v}건`).join(", ")}`
        : "아직 복사한 기록이 없습니다.";
    } catch (e) {
      $("[data-meta]").textContent = `기록을 읽지 못했습니다 (${e.code}). 보안 규칙에 qsa_meta 가 추가됐는지 확인하세요.`;
    }
  }

  // ① 원본 불러오기 (읽기 전용, 기존 앱과 같은 익명 접속)
  btn("load").addEventListener("click", async () => {
    btn("load").disabled = true;
    log("원본에 접속하는 중…");
    try {
      const app = getLinkedApp("seating");
      srcAuth = getAuth(app);
      await srcAuth.authStateReady();
      if (!srcAuth.currentUser || srcAuth.currentUser.email?.toLowerCase() !== ctx.profile.email) await linkSignIn(app);
      const srcDb = getFirestore(app);
      source = {};
      for (const name of COLLECTIONS) {
        log(`${name} 읽는 중…`);
        const snap = await getDocs(collection(srcDb, name));
        source[name] = snap.docs
          .filter((d) => !SKIP[name]?.has(d.id))
          .map((d) => ({ id: d.id, data: d.data() }));
      }
      try {
        const us = await getDocs(collection(srcDb, "quetta_users"));
        approvedUsers = us.docs.map((d) => d.data()).filter((u) => u.approved && u.email);
        await renderUsers();
      } catch (e) { console.warn("[승인 사용자 목록]", e.code || e.message); }
      backedUp = false;
      renderRows(await qsaCounts().catch(() => ({})));
      btn("backup").disabled = false;
      btn("copy").disabled = true;
      log(`원본을 불러왔습니다 (승인 사용자 ${approvedUsers.length}명). 다음으로 백업을 받아주세요.`);
    } catch (e) {
      console.error(e);
      log(`원본을 불러오지 못했습니다 (${e.code || e.message}).`, true);
    } finally {
      btn("load").disabled = false;
    }
  });

  // ② 백업 받기
  btn("backup").addEventListener("click", () => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    const blob = new Blob([JSON.stringify({ project: "quetta-seating", exportedAt: new Date().toISOString(), source }, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `모의고사좌석_원본v2백업_${stamp}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    backedUp = true;
    btn("copy").disabled = false;
    log("백업 파일을 내려받았습니다. 파일이 저장됐는지 확인한 뒤 복사를 진행하세요.");
  });

  // ③ QSA로 복사 (같은 문서 ID로 덮어쓰기 = 다시 복사해도 중복이 생기지 않음)
  btn("copy").addEventListener("click", async () => {
    if (!source || !backedUp) return;
    const total = COLLECTIONS.reduce((n, c) => n + source[c].length, 0);
    if (!confirm(`QSA에 ${total}건을 복사합니다.\nQSA 쪽에 같은 문서가 있으면 원본 내용으로 덮어씁니다.\n(원본은 바뀌지 않습니다)\n\n진행할까요?`)) return;

    btn("copy").disabled = true;
    btn("load").disabled = true;
    try {
      let batch = writeBatch(db), ops = 0, bytes = 0, done = 0, pending = [];
      const flush = async () => {
        if (!ops) return;
        try {
          await batch.commit();
        } catch (e) {
          // 묶음이 실패하면 한 건씩 다시 써서 어느 문서가 문제인지 찾음
          for (const [ref, data, label] of pending) {
            try { await setDoc(ref, data); }
            catch (e2) { throw new Error(`${label} — ${e2.code || e2.message}`); }
          }
        }
        batch = writeBatch(db); ops = 0; bytes = 0; pending = [];
      };
      for (const name of COLLECTIONS) {
        for (const { id, data } of source[name]) {
          const size = utf8Bytes(data);
          if (ops >= BATCH_DOCS || bytes + size > BATCH_BYTES) await flush();
          const ref = doc(db, RENAME[name] || name, DOC_RENAME[name]?.[id] || id);
          batch.set(ref, data);
          pending.push([ref, data, `${name}/${id} (${Math.round(size / 1024)}KB)`]);
          ops++; bytes += size; done++;
          if (done % 50 === 0) log(`복사 중… ${done} / ${total}`);
        }
      }
      await flush();

      const counts = await qsaCounts();
      const states = {};
      for (const name of COLLECTIONS) states[name] = counts[name] >= source[name].length ? "일치" : "확인 필요";
      renderRows(counts, states);

      await setDoc(doc(db, ...META), {
        copiedAt: serverTimestamp(),
        by: user.email.toLowerCase(),
        counts: Object.fromEntries(COLLECTIONS.map((c) => [c, source[c].length])),
      });
      await showMeta();
      log(Object.values(states).every((s) => s === "일치")
        ? `복사 완료 (${total}건). 원본과 문서 수가 일치합니다.`
        : "복사는 끝났지만 문서 수가 다른 컬렉션이 있습니다. 표를 확인하세요.", Object.values(states).some((s) => s !== "일치"));
    } catch (e) {
      console.error(e);
      log(`복사 중 오류가 났습니다 (${e.code || e.message}). 이미 복사된 문서는 다시 복사하면 덮어써집니다.`, true);
      btn("copy").disabled = false;
    } finally {
      btn("load").disabled = false;
    }
  });

  renderRows();
  showMeta();

  // 메뉴를 떠나면 원본 익명 세션 종료
  ctx.track(() => { if (srcAuth?.currentUser) signOut(srcAuth); });
}
