// 제직 접속코드 명부 HTML 생성 (관리자 배포용).
// 코드 = 전화번호 기반 패턴(역순 3217+뒷4 / 정순 뒷4+3217)을 평문으로 계산.
// DB 해시와 대조해 "실제로 로그인되는 코드"만 싣는다 (불일치 시 표시).
// ⚠️ AUTH_SECRET은 node --env-file 로 주입 (source 금지 — 2026-12-13 사고 참고).
// 보안: 코드 값은 stdout에 절대 출력하지 않는다. 결과 HTML은 git-ignored 백업 폴더에만 저장.
// 사용:
//   vercel env pull /tmp/penv --environment=production --yes
//   node --env-file=/tmp/penv scripts/gen-officer-codes-pdf.mjs
//   rm -f /tmp/penv
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import postgres from "postgres";

const pepper = process.env.AUTH_SECRET;
const url = process.env.DATABASE_URL;
if (!url || !pepper) { console.error("DATABASE_URL·AUTH_SECRET 필요 (node --env-file)"); process.exit(1); }
const h = (c) => createHash("sha256").update(`${pepper}:${c}`).digest("hex");

const sql = postgres(url, { max: 1 });
const rows = await sql`
  SELECT u.display_name, u.role_grade, u.title, u.is_admin, u.code_hash,
         right(regexp_replace(m.phone, '[^0-9]', '', 'g'), 4) AS last4,
         (m.phone IS NOT NULL AND length(regexp_replace(m.phone, '[^0-9]', '', 'g')) >= 8) AS has_phone
  FROM app_users u JOIN members m ON m.id = u.member_id
  WHERE u.status = 'active'
    AND (u.role_grade IN ('목사','장로','집사') OR u.title ~ '강도사|전도사|목사')
  ORDER BY
    CASE u.role_grade WHEN '목사' THEN 1 WHEN '장로' THEN 2 WHEN '집사' THEN 3 ELSE 4 END,
    u.display_name`;
await sql.end();

const isReversed = (u) => u.is_admin || u.role_grade === "목사" || u.role_grade === "장로";
const officers = rows.filter((u) => u.has_phone).map((u) => {
  const code = isReversed(u) ? `3217${u.last4}` : `${u.last4}3217`;
  return {
    name: u.display_name,
    grade: u.role_grade,
    title: u.title || u.role_grade,
    isAdmin: u.is_admin,
    pattern: isReversed(u) ? "역순 (3217+전화뒷4)" : "정순 (전화뒷4+3217)",
    code,
    ok: u.code_hash === h(code), // 로그인 되는 코드인지
  };
});

const mismatch = officers.filter((o) => !o.ok).map((o) => o.name);
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const stamp = process.env.STAMP || "";

const rowsHtml = officers.map((o, i) => `
  <tr${o.ok ? "" : ' style="background:#fde8e8"'}>
    <td class="num">${i + 1}</td>
    <td class="name">${esc(o.name)}${o.isAdmin ? ' <span class="badge">관리자</span>' : ""}</td>
    <td>${esc(o.title)}</td>
    <td class="code">${esc(o.code)}${o.ok ? "" : " (불일치!)"}</td>
  </tr>`).join("");

const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<style>
  * { font-family: -apple-system, "Apple SD Gothic Neo", sans-serif; }
  body { margin: 32px; color: #1a2b22; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .sub { color: #5b6b63; font-size: 12px; margin-bottom: 16px; }
  .warn { background: #fff7e6; border: 1px solid #ffd591; border-radius: 6px; padding: 10px 12px; font-size: 12px; color: #8a5a00; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { border: 1px solid #d6e0db; padding: 8px 10px; text-align: left; }
  th { background: #16432f; color: #fff; font-weight: 600; }
  .num { width: 32px; color: #8a9790; text-align: center; }
  .name { font-weight: 600; }
  .code { font-family: ui-monospace, Menlo, monospace; font-size: 15px; letter-spacing: 2px; }
  .badge { font-size: 10px; background: #16432f; color: #fff; border-radius: 10px; padding: 1px 6px; vertical-align: middle; }
  .foot { margin-top: 14px; font-size: 11px; color: #8a9790; }
</style></head><body>
  <h1>관악교회 교적부 — 제직 접속코드</h1>
  <div class="sub">생성일 ${esc(stamp)} · 총 ${officers.length}명 (목사·장로·관리자: 역순 / 집사·강도사·전도사: 정순)</div>
  <div class="warn">보안 안내: 이 문서는 <b>각 제직 본인에게만 개별 전달</b>하세요. 단체 대화방 공지 금지. 코드 분실·유출 시 관리자 화면에서 재발급하면 즉시 무효화됩니다.</div>
  <table>
    <thead><tr><th class="num">#</th><th>이름</th><th>직분</th><th>접속코드</th></tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="foot">코드 체계: 목사·장로·관리자는 3217+전화번호 뒷4자리, 집사·강도사·전도사는 전화번호 뒷4자리+3217. 로그인 주소: gwanak-church.vercel.app</div>
</body></html>`;

const outDir = "관악교회 교적부 백업 데이터";
const htmlPath = `${outDir}/제직-접속코드-${stamp.replace(/[^0-9]/g, "").slice(0, 8) || "latest"}.html`;
writeFileSync(htmlPath, html);
console.log(`제직 ${officers.length}명 | 해시 불일치: ${mismatch.length ? mismatch.join(",") : "없음"}`);
console.log(`HTML 저장: ${htmlPath}`);
