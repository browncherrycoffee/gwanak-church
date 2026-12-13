// 접속 코드 전화번호 전환을 "제직만" 으로 좁힌다 (2026-12-13 담임목사 결정).
// 제직 = 목회자(목사·강도사·전도사) + 장로 + 집사. 그 외('없음' 등급)는
// 지난 전환(set-phone-codes.mjs) 때 바뀐 전화번호 코드를 원래 코드로 되돌린다.
// - 되돌림 출처: code-hash-backup-*.json (전환 직전 원본 해시. 해시만 — 역산 불가)
// - 세션은 건드리지 않는다 (아무도 로그아웃 안 됨)
// - 보안: 코드·해시 값은 출력하지 않는다
// 사용법:
//   리허설: set -a && source .env.local && set +a && node scripts/revert-nonofficer-codes.mjs
//   적용:   ... node scripts/revert-nonofficer-codes.mjs --commit
import { readFileSync, readdirSync } from "node:fs";
import postgres from "postgres";

const COMMIT = process.argv.includes("--commit");
const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL 필요"); process.exit(1); }

// 제직 판정: 등급이 목사/장로/집사이거나, 직함이 목회자(강도사·전도사·목사)
function isOfficer(roleGrade, title) {
  if (["목사", "장로", "집사"].includes(roleGrade)) return true;
  if (title && /강도사|전도사|목사/.test(title)) return true; // 예: 류영협(행정지원·강도사)
  return false;
}

const backupDir = "관악교회 교적부 백업 데이터";
const backupFile = readdirSync(backupDir)
  .filter((f) => f.startsWith("code-hash-backup") && f.endsWith(".json"))
  .sort()
  .pop();
if (!backupFile) { console.error("code-hash-backup 파일 없음"); process.exit(1); }
const backup = JSON.parse(readFileSync(`${backupDir}/${backupFile}`, "utf8"));
const origHashById = new Map(backup.map((b) => [b.id, b.codeHash]));
console.log(`백업: ${backupFile} (${backup.length}명 원본 해시)`);

const sql = postgres(url, { max: 1 });
const [{ db }] = await sql`SELECT current_database() AS db`;
console.log(`대상 DB: ${db} | 모드: ${COMMIT ? "실제 적용" : "리허설(변경 없음)"}`);

const rows = await sql`
  SELECT id, display_name, role_grade, title, code_hash
  FROM app_users WHERE status = 'active'`;

const toRevert = [];
const keepOfficer = [];
for (const u of rows) {
  if (isOfficer(u.role_grade, u.title)) { keepOfficer.push(u); continue; }
  const orig = origHashById.get(u.id);
  if (!orig) continue; // 백업에 없으면(전화 없던 사용자) 전환 대상도 아니었음 — 건너뜀
  if (orig !== u.code_hash) toRevert.push({ ...u, orig }); // 현재와 다르면 되돌림 필요
}

console.log(`\n제직(전화번호 코드 유지): ${keepOfficer.length}명`);
for (const u of keepOfficer) console.log(`  유지  ${u.role_grade.padEnd(5)} ${u.title ? "("+u.title+") " : ""}${u.display_name}`);
console.log(`\n비제직 → 원래 코드로 되돌림: ${toRevert.length}명`);
for (const u of toRevert) console.log(`  되돌림  ${u.display_name}`);

if (!COMMIT) {
  console.log("\n리허설 완료 — 적용하려면 --commit");
  await sql.end();
  process.exit(0);
}

let done = 0;
for (const u of toRevert) {
  await sql`UPDATE app_users SET code_hash = ${u.orig}, updated_at = now() WHERE id = ${u.id}`;
  done++;
}
// 검증: 되돌린 사용자의 DB 해시가 백업 원본과 일치
const after = await sql`SELECT id, code_hash FROM app_users WHERE status = 'active'`;
const nowById = new Map(after.map((r) => [r.id, r.code_hash]));
const bad = toRevert.filter((u) => nowById.get(u.id) !== u.orig);
console.log(`\n적용 완료: ${done}명 | 검증: ${bad.length === 0 ? "전원 원본과 일치" : `불일치 ${bad.length}명!`}`);
await sql.end();
process.exit(bad.length === 0 ? 0 : 1);
