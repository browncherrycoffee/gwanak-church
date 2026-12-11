import { NextResponse } from "next/server";
import { inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { pastoralRecords, pastoralNotes, appUsers, members } from "@/db/schema";
import { getAuthUser } from "@/lib/server-auth";
import { canViewPastoralNote } from "@/lib/permissions";

export const dynamic = "force-dynamic";

// GET /api/pastoral/digest — 심방 내용 모아보기 (읽기 전용).
// 열람: 관리자·목사·장로만 (2026-12-10 담임목사 요청). 집사·행정지원은 403 —
// 기존 /api/pastoral(심방기록 목록·작성)의 권한은 그대로 두고, 이 경로만 좁다.
function canViewDigest(user: { isAdmin: boolean; roleGrade: string }): boolean {
  return user.isAdmin || user.roleGrade === "목사" || user.roleGrade === "장로";
}

export async function GET() {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  if (!canViewDigest(user)) {
    return NextResponse.json({ error: "권한이 없습니다." }, { status: 403 });
  }

  try {
    const records = await db
      .select()
      .from(pastoralRecords)
      .orderBy(sql`${pastoralRecords.visitedAt} DESC NULLS LAST, ${pastoralRecords.createdAt} DESC`);

    const recordIds = records.map((r) => r.id);
    const notes = recordIds.length
      ? await db.select().from(pastoralNotes).where(inArray(pastoralNotes.recordId, recordIds))
      : [];
    // 비공개 메모는 기존 규칙 그대로: 작성자 본인·담임목사·관리자만
    const visibleNotes = notes.filter((n) => canViewPastoralNote(user, n.authorUserId));
    const notesByRecord = new Map<string, typeof visibleNotes>();
    for (const n of visibleNotes) {
      const list = notesByRecord.get(n.recordId);
      if (list) list.push(n);
      else notesByRecord.set(n.recordId, [n]);
    }

    // 내용이 아예 없는(메모만 있는데 열람 불가) 기록은 목록·건수에도 싣지 않는다
    const visibleRecords = records.filter(
      (r) => (r.sharedContent && r.sharedContent.trim()) || notesByRecord.has(r.id),
    );

    // 성도 이름·작성자 이름 조인
    const memberIds = [...new Set(visibleRecords.map((r) => r.memberId))];
    const memberRows = memberIds.length
      ? await db
          .select({ id: members.id, name: members.name, nanumjo: members.nanumjo })
          .from(members)
          .where(inArray(members.id, memberIds))
      : [];
    const memberMap = new Map(memberRows.map((m) => [m.id, m]));

    const userIds = [
      ...new Set([
        ...visibleRecords.map((r) => r.authorUserId),
        ...visibleNotes.map((n) => n.authorUserId),
      ].filter(Boolean)),
    ] as string[];
    const nameRows = userIds.length
      ? await db
          .select({ id: appUsers.id, name: appUsers.displayName })
          .from(appUsers)
          .where(inArray(appUsers.id, userIds))
      : [];
    const nameMap = new Map(nameRows.map((r) => [r.id, r.name]));

    return NextResponse.json(
      {
        records: visibleRecords.map((r) => ({
          id: r.id,
          memberId: r.memberId,
          memberName: memberMap.get(r.memberId)?.name ?? "알 수 없음",
          nanumjo: memberMap.get(r.memberId)?.nanumjo ?? null,
          visitedAt: r.visitedAt,
          sharedContent: r.sharedContent,
          authorName: r.authorUserId ? (nameMap.get(r.authorUserId) ?? "알 수 없음") : "작성자 미상",
          createdAt: r.createdAt.toISOString(),
          privateNotes: (notesByRecord.get(r.id) ?? []).map((n) => ({
            id: n.id,
            content: n.content,
            authorName: nameMap.get(n.authorUserId) ?? "알 수 없음",
            createdAt: n.createdAt.toISOString(),
          })),
        })),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[GET /api/pastoral/digest]", err);
    return NextResponse.json({ error: "조회 실패" }, { status: 500 });
  }
}
