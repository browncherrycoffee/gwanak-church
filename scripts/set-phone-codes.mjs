// 접속 코드를 "전화번호 뒷 4자리 + 3217"(8자리)로 일괄 전환 (2026-12-10 담임목사 요청).
// - 대상: 활성 사용자 중 연결된 성도의 전화번호가 있는 전원 (관리자 포함 — 사용자 결정)
// - 제외: 뒷 4자리가 다른 활성 사용자와 겹치는 사람 (같은 코드가 되므로) → 기존 코드 유지
// - 기존 로그인 세션은 삭제하지 않는다 (아무도 끊기지 않음; 새 로그인부터 새 코드)
// - 보안: 코드 값은 어디에도 출력하지 않는다. 기존 code_hash는 복구용으로 백업 폴더에 저장.
//
// ⚠️ AUTH_SECRET은 반드시 `node --env-file` 로 주입할 것. `source <(...)` 로 읽으면
//    비밀값에 든 셸 특수문자($ 등)가 손상되어 pepper가 달라지고, 그러면 기록한 해시가
//    런타임과 안 맞아 전원 로그인 불가가 된다 (2026-12-13 실제 사고). 운영 pepper는
//    .env.local에 없으므로 `vercel env pull` 로 받은 파일을 --env-file 로 쓴다.
// 사용법 (운영 pepper 포함 파일을 node가 직접 파싱):
//   vercel env pull /tmp/penv --environment=production --yes
//   리허설: node --env-file=/tmp/penv scripts/set-phone-codes.mjs
//   적용:   node --env-file=/tmp/penv scripts/set-phone-codes.mjs --commit
//   끝나면: rm -f /tmp/penv
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import postgres from "postgres";

const COMMIT = process.argv.includes("--commit");
const url = process.env.DATABASE_URL;
const pepper = process.env.AUTH_SECRET;
if (!url) { console.error("DATABASE_URL 필요"); process.exit(1); }
if (!pepper) { console.error("AUTH_SECRET 필요 — 서버와 같은 pepper 없이는 해시가 어긋나 전원 로그인 불가가 된다. node --env-file 사용(저 위 주의 참고)"); process.exit(1); }

// src/lib/access-codes.ts hashCode와 반드시 동일해야 함
const hashCode = (code) => createHash("sha256").update(`${pepper}:${code}`).digest("hex");

const sql = postgres(url, { max: 1 });
const [{ db }] = await sql`SELECT current_database() AS db`;
console.log(`대상 DB: ${db} | 모드: ${COMMIT ? "실제 적용" : "리허설(변경 없음)"}`);

// 제직만 대상 (2026-12-13 담임목사 결정): 목회자(목사·강도사·전도사)+장로+집사.
// 그 외('없음' 등급)는 전화번호 코드를 쓰지 않는다.
const rows = await sql`
  SELECT u.id, u.display_name, u.role_grade, u.title, u.is_admin, u.code_hash,
         right(regexp_replace(m.phone, '[^0-9]', '', 'g'), 4) AS last4
  FROM app_users u
  JOIN members m ON m.id = u.member_id
  WHERE u.status = 'active'
    AND m.phone IS NOT NULL
    AND length(regexp_replace(m.phone, '[^0-9]', '', 'g')) >= 8
    AND (u.role_grade IN ('목사', '장로', '집사')
         OR u.title ~ '강도사|전도사|목사')
  ORDER BY u.role_grade, u.display_name`;

// 패턴 분기 (2026-12-13 담임목사 결정): 목사·장로·관리자는 집사와 같은 패턴이면
// 쉽게 노출되므로 "3217 + 뒷4자리" 역순. 그 외 제직(집사·강도사·전도사)은 "뒷4자리 + 3217".
// 역순 대상 = 심방 모아보기 열람 권한자(관리자·목사·장로)와 동일 집합.
const isReversed = (u) => u.is_admin || u.role_grade === "목사" || u.role_grade === "장로";
const SUFFIX = "3217";
const convert = rows.map((u) => ({
  ...u,
  pattern: isReversed(u) ? "역순" : "정순",
  newCode: isReversed(u) ? `${SUFFIX}${u.last4}` : `${u.last4}${SUFFIX}`,
}));

// 코드 충돌 검사: 같은 코드가 되는 그룹을 찾는다.
// 담임목사 결정상 "권한이 같은" 사람끼리는 겹쳐도 허용(예: 같은 장로끼리) — 경고만.
// 등급·관리자 여부가 다른 사람끼리 겹치면 신원이 섞이므로 중단.
const byCode = new Map();
for (const c of convert) {
  const list = byCode.get(c.newCode);
  if (list) list.push(c);
  else byCode.set(c.newCode, [c]);
}
let fatalCollision = false;
for (const [, group] of byCode) {
  if (group.length < 2) continue;
  const perms = new Set(group.map((g) => `${g.role_grade}|${g.is_admin}`));
  const names = group.map((g) => g.display_name).join(", ");
  if (perms.size > 1) {
    console.error(`중단: 권한이 다른 사용자끼리 코드 충돌 — ${names}`);
    fatalCollision = true;
  } else {
    console.log(`  (경고) 같은 코드 공유 — ${names} (권한 동일, 담임목사 승인 범위)`);
  }
}
// 전환 대상이 아닌 활성 사용자(비제직·기존 코드)와도 충돌하면 안 됨
const convertIds = new Set(convert.map((c) => c.id));
const allActive = await sql`SELECT id, code_hash FROM app_users WHERE status = 'active'`;
const newHashSet = new Set(convert.map((c) => hashCode(c.newCode)));
for (const k of allActive) {
  if (!convertIds.has(k.id) && newHashSet.has(k.code_hash)) {
    console.error("중단: 새 코드가 비전환 사용자의 기존 코드와 충돌");
    fatalCollision = true;
  }
}
if (fatalCollision) { await sql.end(); process.exit(1); }

console.log(`\n전환 대상(제직): ${convert.length}명`);
for (const c of convert) {
  console.log(`  ${c.pattern}  ${c.role_grade}${c.is_admin ? "★관리자" : ""} ${c.title ? "(" + c.title + ") " : ""}${c.display_name}`);
}

if (!COMMIT) {
  console.log("\n리허설 완료 — 적용하려면 --commit 으로 다시 실행");
  await sql.end();
  process.exit(0);
}

// 복구용 백업: 활성 전원의 기존 code_hash (해시만 — pepper 없이는 역산 불가).
// 제직만이 아니라 전원을 담아야 '최신 백업'이 완전해져 되돌리기 도구가 안전하다.
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const backupPath = `관악교회 교적부 백업 데이터/code-hash-backup-${stamp}.json`;
const backupRows = await sql`SELECT id, display_name, code_hash FROM app_users WHERE status = 'active'`;
writeFileSync(
  backupPath,
  JSON.stringify(backupRows.map((r) => ({ id: r.id, name: r.display_name, codeHash: r.code_hash })), null, 2),
);
console.log(`\n기존 해시 백업(활성 ${backupRows.length}명): ${backupPath}`);

let done = 0;
for (const c of convert) {
  await sql`
    UPDATE app_users
    SET code_hash = ${hashCode(c.newCode)}, code_issued_at = now(), updated_at = now()
    WHERE id = ${c.id}`;
  done++;
}
// 세션은 건드리지 않는다 — 기존 접속 유지, 새 로그인부터 새 코드 사용

// 검증: 전환 대상 전원의 DB 해시가 기대 해시와 일치하는가
const verifyAll = await sql`SELECT id, code_hash FROM app_users WHERE status = 'active'`;
const hashById = new Map(verifyAll.filter((v) => convertIds.has(v.id)).map((v) => [v.id, v.code_hash]));
const bad = convert.filter((c) => hashById.get(c.id) !== hashCode(c.newCode));
console.log(`\n적용 완료: ${done}명 | 검증: ${bad.length === 0 ? "전원 일치" : `불일치 ${bad.length}명!`}`);
await sql.end();
process.exit(bad.length === 0 ? 0 : 1);
