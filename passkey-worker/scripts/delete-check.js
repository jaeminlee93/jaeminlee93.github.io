// 과제 8 패스키 삭제 검증 스크립트 (demo-a)
// https://jaeminlee93.github.io 페이지의 Console 에 붙여 넣어 실행한다.
// 인증 창이 세 번 뜬다:
//   1) 아무 패스키로 로그인
//   2) 삭제한 "노트북 Windows Hello" 로 로그인 시도 → Windows Hello 선택
//   3) 남은 "구글 비밀번호 관리자" 로 로그인 → Google 비밀번호 관리자 선택
(async () => {
  const API = "https://intro-passkey.jaeminlee93.workers.dev";
  const USER = "demo-a";
  const DELETE_NAME = "노트북 Windows Hello";
  const rows = [];
  const mask = (t) => (t ? t.slice(0, 4) + "…" + t.slice(-3) : t);

  async function call(label, path, method, body, token) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    const res = await fetch(API + path, { method: method || "GET", headers, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    const shown = JSON.parse(JSON.stringify(data));
    if (shown.token) shown.token = mask(shown.token);
    rows.push({ 단계: label, 요청: (method || "GET") + " " + path, 상태: res.status, 응답: JSON.stringify(shown).slice(0, 140) });
    return { status: res.status, data };
  }

  // onlyId 를 주면 그 패스키로만 서명하게 한다 (삭제한 패스키로 시도할 때 사용)
  async function login(label, onlyId) {
    const o = await call(label + ": 챌린지 발급", "/api/login/options", "POST", { username: USER });
    const opts = structuredClone(o.data);
    if (onlyId) opts.allowCredentials = [{ id: onlyId, type: "public-key", transports: ["internal"] }];
    const cred = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(opts) });
    const v = await call(label, "/api/login/verify", "POST", { response: cred.toJSON() });
    return v.data.token;
  }

  // 1) 로그인하고 패스키 목록 확인
  const token1 = await login("1. 로그인");
  const before = await call("삭제 전 패스키 목록", "/api/credentials", "GET", null, token1);
  const target = (before.data.credentials || []).find((c) => c.name === DELETE_NAME);
  if (!target) { console.table(rows); console.error("'" + DELETE_NAME + "' 패스키를 찾지 못했습니다."); return; }

  // 2) 하나 삭제
  await call("'" + DELETE_NAME + "' 삭제", "/api/credentials/" + encodeURIComponent(target.id), "DELETE", null, token1);
  await call("삭제 후 패스키 목록", "/api/credentials", "GET", null, token1);
  await call("로그아웃", "/api/logout", "POST", null, token1);

  // 3) 삭제한 패스키로 로그인 시도 → 거절
  await login("2. 삭제한 패스키로 로그인 (거절되어야 함)", target.id);

  // 4) 남은 패스키로 로그인 → 성공
  const token2 = await login("3. 남은 패스키로 로그인 (성공해야 함)");
  await call("내 비공개 자료", "/api/private", "GET", null, token2);

  // 5) 마지막 패스키 삭제 시도 → 막힘
  const left = await call("남은 패스키 목록", "/api/credentials", "GET", null, token2);
  const last = (left.data.credentials || [])[0];
  if (last) await call("마지막 패스키 삭제 시도 (막혀야 함)", "/api/credentials/" + encodeURIComponent(last.id), "DELETE", null, token2);
  await call("로그아웃", "/api/logout", "POST", null, token2);

  console.table(rows);
  window.passkeyDeleteRows = rows;
  console.log("전체 기록을 복사하려면 아래 줄을 입력하세요:  copy(JSON.stringify(passkeyDeleteRows, null, 2))");
})();
