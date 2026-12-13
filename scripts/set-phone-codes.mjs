// 접속 코드를 "전화번호 뒷 4자리 + 3217"(8자리)로 일괄 전환 (2026-12-10 담임목사 요청).
// - 대상: 활성 사용자 중 연결된 성도의 전화번호가 있는 전원 (관리자 포함 — 사용자 결정)
// - 제외: 뒷 4자리가 다른 활성 사용자와 겹치는 사람 (같은 코드가 되므로) → 기존 코드 유지
// - 기존 로그인 세션은 삭제하지 않는다 (아무도 끊기지 않음; 새 로그인부터 새 코드)
// - 보안: 코드 값은 어디에도 출력하지 않는다. 기존 code_hash는 복구용으로 백업 폴더에 저장.
// 사용법:
//   리허설: set -a && source .env.local && set +a && node scripts/set-phone-codes.mjs
//   적용:   ... node scripts/set-phone-codes.mjs --commit
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import postgres from "postgres";

const COMMIT = process.argv.includes("--commit");
const url = process.env.DATABASE_URL;
const pepper = process.env.AUTH_SECRET;
if (!url) { console.error("DATABASE_URL 필요"); process.exit(1); }
if (!pepper) { console.error("AUTH_SECRET 필요 — 서버와 같은 pepper 없이는 해시가 어긋나 전원 로그인 불가가 된다"); process.exit(1); }

// src/lib/access-codes.ts hashCode와 반드시 동일해야 함
const hashCode = (code) => createHash("sha256").update(`${pepper}:${code}`).digest("hex");

const sql = postgres(url, { max: 1 });
const [{ db }] = await sql`SELECT current_database() AS db`;
console.log(`대상 DB: ${db} | 모드: ${COMMIT ? "실제 적용" : "리허설(변경 없음)"}`);

// 제직만 대상 (2026-12-13 담임목사 결정): 목회자(목사·강도사·전도사)+장로+집사.
// 그 외('없음' 등급)는 전화번호 코드를 쓰지 않는다.
const rows = await sql`
  SELECT u.id, u.display_name, u.is_admin, u.code_hash,
         right(regexp_replace(m.phone, '[^0-9]', '', 'g'), 4) AS last4
  FROM app_users u
  JOIN members m ON m.id = u.member_id
  WHERE u.status = 'active'
    AND m.phone IS NOT NULL
    AND length(regexp_replace(m.phone, '[^0-9]', '', 'g')) >= 8
    AND (u.role_grade IN ('목사', '장로', '집사')
         OR u.title ~ '강도사|전도사|목사')
  ORDER BY u.display_name`;

// 뒷 4자리 중복 그룹 → 전환 제외 (코드가 같아져 본인 식별 불가)
const byLast4 = new Map();
for (const r of rows) {
  const list = byLast4.get(r.last4);
  if (list) list.push(r);
  else byLast4.set(r.last4, [r]);
}

const convert = [];
const skip = [];
for (const [last4, group] of byLast4) {
  if (group.length > 1) skip.push(...group);
  else convert.push({ ...group[0], newCode: `${last4}3217` });
}

// 새 코드끼리·기존 유지 코드와 해시 충돌이 없는지 최종 확인
const newHashes = new Set(convert.map((c) => hashCode(c.newCode)));
if (newHashes.size !== convert.length) {
  console.error("중단: 새 코드 해시 충돌 — 로직 오류");
  await sql.end();
  process.exit(1);
}
const convertIds = new Set(convert.map((c) => c.id));
const allActive = await sql`SELECT id, code_hash FROM app_users WHERE status = 'active'`;
const keptHashRows = allActive.filter((u) => !convertIds.has(u.id));
for (const k of keptHashRows) {
  if (newHashes.has(k.code_hash)) {
    console.error("중단: 새 코드가 유지되는 기존 코드와 충돌");
    await sql.end();
    process.exit(1);
  }
}

console.log(`\n전환 대상: ${convert.length}명`);
for (const c of convert) console.log(`  전환  ${c.display_name}${c.is_admin ? " (관리자)" : ""}`);
console.log(`\n제외(뒷4자리 중복 → 기존 코드 유지): ${skip.length}명`);
for (const s of skip) console.log(`  유지  ${s.display_name}`);

if (!COMMIT) {
  console.log("\n리허설 완료 — 적용하려면 --commit 으로 다시 실행");
  await sql.end();
  process.exit(0);
}

// 복구용 백업: 기존 code_hash만 저장 (코드 아님 — 해시는 pepper 없이는 역산 불가)
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const backupPath = `관악교회 교적부 백업 데이터/code-hash-backup-${stamp}.json`;
writeFileSync(
  backupPath,
  JSON.stringify(rows.map((r) => ({ id: r.id, name: r.display_name, codeHash: r.code_hash })), null, 2),
);
console.log(`\n기존 해시 백업: ${backupPath}`);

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
