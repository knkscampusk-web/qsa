// 로그인 + 허용목록(계정·권한) 확인
// 화면 쪽 확인은 "안내용"이고, 실제 접근 차단은 firestore.rules 가 합니다.
import {
  GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged,
  getAuth, signInWithCredential,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { auth, db } from "./firebase.js";

const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });

// 연결 프로젝트 로그인용 Google 인증 정보. 메모리에만 두고 저장하지 않습니다.
let googleCredential = null;

export async function signInWithGoogle() {
  const result = await signInWithPopup(auth, provider);
  googleCredential = GoogleAuthProvider.credentialFromResult(result);
  return result.user;
}

export function logout() {
  googleCredential = null;
  return signOut(auth);
}

// 허용목록: qsa_admins/{이메일 소문자} 문서가 있어야 통과. 있으면 계정 정보(역할·부서·메뉴)를 돌려줌
export async function loadProfile(user) {
  if (!user?.email || !user.emailVerified) return null;
  const snap = await getDoc(doc(db, "qsa_admins", user.email.toLowerCase()));
  if (!snap.exists()) return null;
  const d = snap.data();
  return {
    email: user.email.toLowerCase(),
    name: d.name || "",
    dept: d.dept || "",
    role: d.role === "admin" ? "admin" : "member",
    menus: Array.isArray(d.menus) ? d.menus : [],
  };
}

// 상태 변화 구독: cb({ state: "signedOut" | "allowed" | "denied" | "error", user, error })
// 거부/오류로 로그아웃시킬 때, 뒤따르는 "로그아웃됨" 이벤트가 안내 문구를 지우지 않도록
// 사유를 들고 있다가 그 이벤트에서 함께 넘깁니다.
let pendingReason = null;

export function watchAuth(cb) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      const reason = pendingReason;
      pendingReason = null;
      return cb(reason || { state: "signedOut" });
    }
    try {
      const profile = await loadProfile(user);
      if (profile) return cb({ state: "allowed", user, profile });
      // 권한 요청(잔디 알림)에 쓸 로그인 토큰 — 메모리에만 두고 저장하지 않음(1시간 뒤 만료)
      let idToken = "";
      try { idToken = await user.getIdToken(); } catch (e) { /* 무시 */ }
      pendingReason = { state: "denied", email: user.email, name: user.displayName || "", idToken };
    } catch (error) {
      pendingReason = { state: "error", error };
    }
    await logout();
  });
}

// 2·3단계: 연결 프로젝트에도 같은 Google 계정으로 로그인
// (새로고침 후에는 인증 정보가 없으므로 Google 창이 한 번 더 뜰 수 있습니다)
export async function linkSignIn(linkedApp) {
  const linkedAuth = getAuth(linkedApp);
  if (linkedAuth.currentUser) return linkedAuth.currentUser;
  if (googleCredential) {
    return (await signInWithCredential(linkedAuth, googleCredential)).user;
  }
  return (await signInWithPopup(linkedAuth, provider)).user;
}
