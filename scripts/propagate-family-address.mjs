// 같은 가족으로 연결된 성도 중 주소가 비어 있는 사람에게 가족 주소를 반영한다.
// 가족 연결은 members.family_members(이름 배열) 기반. 이름→교인 해석이 유일할 때만 간선 인정(동명이인 보호).
// 연결요소(가족) 안의 '입력된 주소'가 1개로 일치할 때만 빈 주소 교인에 복사한다(2개 이상이면 충돌로 건너뜀).
// updated_at을 갱신해 접속 중 기기가 폴링으로 자동 최신화된다.
// 사용: set -a && source .env.local && set +a && node scripts/propagate-family-address.mjs [--commit]
import postgres from "postgres";

const COMMIT = process.argv.includes("--commit");
const sql = postgres(process.env.DATABASE_URL, { max: 1 });
const [{ db }] = await sql`SELECT current_database() AS db`;
console.log(`DB: ${db} | 모드: ${COMMIT ? "실제 적용" : "리허설(변경 없음)"}`);

const norm = (s) => (s ?? "").trim().replace(/\s+/g, " ");
const rows = await sql`SELECT id, name, address, detail_address, family_members FROM members`;

// 이름 → 교인 목록
const byName = new Map();
for (const r of rows) {
  const list = byName.get(r.name) || [];
  list.push(r);
  byName.set(r.name, list);
}
const byId = new Map(rows.map((r) => [r.id, r]));

// 인접 그래프 (유일 이름 해석만)
const adj = new Map(rows.map((r) => [r.id, new Set()]));
let ambiguous = 0;
for (const r of rows) {
  for (const nm of r.family_members ?? []) {
    const cands = byName.get(norm(nm)) || byName.get(nm) || [];
    if (cands.length !== 1) { if (nm) ambiguous++; continue; } // 동명이인/미등록 → 간선 생략
    const other = cands[0];
    if (other.id === r.id) continue;
    adj.get(r.id).add(other.id);
    adj.get(other.id).add(r.id);
  }
}

// 연결요소 탐색
const seen = new Set();
const families = [];
for (const r of rows) {
  if (seen.has(r.id)) continue;
  const stack = [r.id];
  const comp = [];
  seen.add(r.id);
  while (stack.length) {
    const id = stack.pop();
    comp.push(id);
    for (const nb of adj.get(id)) if (!seen.has(nb)) { seen.add(nb); stack.push(nb); }
  }
  if (comp.length > 1) families.push(comp);
}

let fillCount = 0, conflictFamilies = 0;
const updates = [];
for (const comp of families) {
  const members = comp.map((id) => byId.get(id));
  const withAddr = members.filter((m) => norm(m.address));
  const distinctAddr = new Set(withAddr.map((m) => norm(m.address)));
  if (distinctAddr.size === 0) continue;
  if (distinctAddr.size > 1) { conflictFamilies++; continue; } // 가족 내 주소 불일치 → 안전상 건너뜀
  // 대표 주소 (원본 표기) + 상세주소(비어있지 않은 것 우선)
  const ref = withAddr[0];
  const targetAddr = ref.address;
  const targetDetail = withAddr.map((m) => m.detail_address).find((d) => norm(d)) ?? null;
  for (const m of members) {
    if (!norm(m.address)) {
      updates.push({ id: m.id, name: m.name, address: targetAddr, detail: targetDetail });
      fillCount++;
    }
  }
}

console.log(`가족(2인+) ${families.length}그룹 | 동명이인/미등록 링크 생략 ${ambiguous}건 | 주소충돌 가족 ${conflictFamilies}그룹`);
console.log(`주소 반영 대상: ${fillCount}명`);
for (const u of updates) console.log(`  ${u.name} ← 가족 주소 적용${u.detail ? " (상세 포함)" : ""}`);

if (!COMMIT) { console.log("\n리허설 완료 — 적용하려면 --commit"); await sql.end(); process.exit(0); }

let done = 0;
for (const u of updates) {
  await sql`UPDATE members SET address=${u.address}, detail_address=${u.detail}, updated_at=now() WHERE id=${u.id}`;
  done++;
}
console.log(`\n적용 완료: ${done}명`);
await sql.end();
