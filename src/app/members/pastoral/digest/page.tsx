"use client";

import { useState, useEffect, useCallback, useSyncExternalStore } from "react";
import Link from "next/link";
import { Cross, ArrowLeft, Lock, MagnifyingGlass, X } from "@phosphor-icons/react";
import { getAuthInfo, loadAuthInfo, subscribeAuth, subscribeServerUpdate } from "@/lib/member-store";

// 심방 내용 모아보기 — 관리자·목사·장로 전용 (2026-12-10 담임목사 요청).
// 읽기 전용: 작성·수정은 기존 심방 목록(/members/pastoral)에서 한다.

interface DigestNote {
  id: string;
  content: string;
  authorName: string;
  createdAt: string;
}

interface DigestRecord {
  id: string;
  memberId: string;
  memberName: string;
  nanumjo: string | null;
  visitedAt: string | null;
  sharedContent: string | null;
  authorName: string;
  createdAt: string;
  privateNotes: DigestNote[];
}

const ALLOWED_GRADES = ["목사", "장로"];

// 전체 심방기록 열람은 관리자·목사·장로 (2026-12-13 담임목사 결정).
// 서버(/api/pastoral/digest)가 최종 판단하며, 여기선 화면 표시용.
function hasDigestPermission(): boolean {
  const info = getAuthInfo();
  if (!info || !info.authenticated) return false;
  if (info.isAdmin) return true;
  return !!info.roleGrade && ALLOWED_GRADES.includes(info.roleGrade);
}

function formatDate(iso: string | null): string {
  if (!iso) return "";
  const d = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return iso;
  const [y, m, day] = d.split("-");
  return `${y}년 ${m}월 ${day}일`;
}

function monthLabel(isoDate: string | null): string {
  if (!isoDate) return "날짜 미기재";
  const m = /^(\d{4})-(\d{2})/.exec(isoDate);
  if (!m) return "날짜 미기재";
  return `${m[1]}년 ${m[2]}월`;
}

export default function PastoralDigestPage() {
  const authInfo = useSyncExternalStore(subscribeAuth, getAuthInfo, getAuthInfo);
  const [authLoading, setAuthLoading] = useState(true);
  const [records, setRecords] = useState<DigestRecord[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState("");
  const [query, setQuery] = useState("");
  // 글자 크기 단계: 0=기본, 1=더 크게, 2=더더 크게 (심방 목록과 동일 설정 공유)
  const [fontScale, setFontScale] = useState(0);

  useEffect(() => {
    loadAuthInfo().finally(() => setAuthLoading(false));
  }, []);

  // 저장된 글자 크기 복원 (심방 목록과 같은 키 공유)
  useEffect(() => {
    const saved = Number(localStorage.getItem("pastoral-font-scale"));
    if (saved === 1 || saved === 2) setFontScale(saved);
  }, []);

  const changeFontScale = (n: number) => {
    setFontScale(n);
    try { localStorage.setItem("pastoral-font-scale", String(n)); } catch { /* 무시 */ }
  };

  const canView = !authLoading && hasDigestPermission();

  const fetchRecords = useCallback(async () => {
    setDataLoading(true);
    setDataError("");
    try {
      const res = await fetch("/api/pastoral/digest", { cache: "no-store" });
      if (res.status === 403) {
        setDataError("forbidden");
        return;
      }
      if (!res.ok) {
        setDataError("fetch-error");
        return;
      }
      const data = (await res.json()) as { records: DigestRecord[] };
      setRecords(data.records ?? []);
    } catch {
      setDataError("fetch-error");
    } finally {
      setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    if (canView) fetchRecords();
  }, [canView, fetchRecords]);

  // 다른 기기의 변경(2초 버전 폴링) 시 자동 재조회 — 기존 동기화 체계 그대로 사용
  useEffect(() => {
    if (!canView) return;
    return subscribeServerUpdate(() => fetchRecords());
  }, [canView, fetchRecords]);

  // 공백 무시 부분 일치 — "임 정우"/"임정우" 모두 매칭 (기도 목록 검색과 동일 규칙)
  const q = query.trim().replace(/\s+/g, "");
  const filtered = q
    ? records.filter(
        (r) =>
          r.memberName.replace(/\s+/g, "").includes(q) ||
          r.authorName.replace(/\s+/g, "").includes(q) ||
          (r.sharedContent ?? "").replace(/\s+/g, "").includes(q),
      )
    : records;

  const grouped = new Map<string, DigestRecord[]>();
  for (const r of filtered) {
    const key = monthLabel(r.visitedAt ?? r.createdAt.slice(0, 10));
    const existing = grouped.get(key);
    if (existing) existing.push(r);
    else grouped.set(key, [r]);
  }

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <p className="text-sm text-muted-foreground">권한 확인 중...</p>
      </div>
    );
  }

  if (!authInfo?.authenticated || !canView) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm text-center space-y-3">
          <Link href="/" className="inline-block mb-2">
            <Cross weight="fill" className="h-8 w-8 text-primary mx-auto" />
          </Link>
          <h1 className="text-lg font-semibold">심방 내용 모아보기</h1>
          <p className="text-sm text-muted-foreground">
            {authInfo?.authenticated
              ? "이 페이지는 관리자·목사님·장로님만 열람할 수 있습니다."
              : "로그인이 필요합니다."}
          </p>
          <Link
            href="/members"
            className="text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            돌아가기
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <header className="border-b bg-background">
        <div className="mx-auto flex h-12 max-w-3xl items-center gap-3 px-4">
          <Link href="/" className="shrink-0">
            <Cross weight="fill" className="h-7 w-7 text-primary" />
          </Link>
          <Link
            href="/members/pastoral"
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft weight="light" className="h-4 w-4" />
            심방 목록
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8">
        <div className="mb-2 flex items-center justify-between">
          <h1 className="text-3xl font-bold">심방 내용 모아보기</h1>
          {!dataLoading && (
            <span className="text-lg text-muted-foreground">총 {filtered.length}건</span>
          )}
        </div>
        <p className="mb-5 text-sm text-muted-foreground">
          관리자·목사님·장로님만 열람할 수 있는 읽기 전용 페이지입니다. (전체 심방기록)
        </p>

        {/* 글자 크기 조정 — 심방 목록과 동일 설정 공유 */}
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-base text-muted-foreground">글자 크기</span>
          {["기본", "더 크게", "더더 크게"].map((label, i) => (
            <button
              key={label}
              type="button"
              onClick={() => changeFontScale(i)}
              aria-pressed={fontScale === i}
              className={`rounded-md border px-3 py-1.5 text-base transition-colors ${
                fontScale === i
                  ? "bg-primary text-primary-foreground border-primary font-semibold"
                  : "text-muted-foreground hover:bg-secondary"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* 검색 — 고령 사용자 가독성: 크게 */}
        <div className="relative mb-6">
          <MagnifyingGlass
            weight="bold"
            className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="이름으로 검색 (작성자·내용도 가능)"
            className="flex h-12 w-full rounded-lg border-2 bg-background pl-11 pr-10 py-2 text-lg placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted-foreground hover:text-foreground"
            >
              <X weight="bold" className="h-4 w-4" />
            </button>
          )}
        </div>

        {dataLoading && (
          <div className="py-12 text-center text-sm text-muted-foreground">불러오는 중...</div>
        )}
        {!dataLoading && dataError === "forbidden" && (
          <div className="py-12 text-center text-sm text-muted-foreground">
            서버에서 열람 권한이 없다고 응답했습니다.
          </div>
        )}
        {!dataLoading && dataError === "fetch-error" && (
          <div className="py-12 text-center text-sm text-destructive">
            데이터를 불러오지 못했습니다.{" "}
            <button
              type="button"
              onClick={fetchRecords}
              className="underline hover:text-destructive/80"
            >
              다시 시도
            </button>
          </div>
        )}
        {!dataLoading && !dataError && filtered.length === 0 && (
          <div className="py-12 text-center text-sm text-muted-foreground">
            {q ? "검색 결과가 없습니다." : "심방 기록이 없습니다."}
          </div>
        )}

        {!dataLoading && !dataError && filtered.length > 0 && (
          <div
            className="space-y-8"
            style={fontScale > 0 ? { zoom: fontScale === 1 ? 1.2 : 1.45 } : undefined}
          >
            {Array.from(grouped.entries()).map(([month, recs]) => (
              <div key={month}>
                <div className="flex items-center gap-2 mb-3">
                  <span className="text-base font-semibold text-muted-foreground">{month}</span>
                  <span className="text-sm text-muted-foreground/70 bg-muted rounded-full px-2.5 py-0.5">
                    {recs.length}건
                  </span>
                  <div className="flex-1 h-px bg-border" />
                </div>

                <div className="space-y-3">
                  {recs.map((r) => (
                    <div key={r.id} className="rounded-lg border bg-card p-4 space-y-2">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <Link
                          href={`/members/${r.memberId}`}
                          className="font-semibold text-xl hover:text-primary transition-colors"
                        >
                          {r.memberName}
                        </Link>
                        {r.nanumjo && (
                          <span className="text-sm text-muted-foreground bg-muted rounded-full px-2 py-0.5">
                            {r.nanumjo}
                          </span>
                        )}
                        {r.visitedAt && (
                          <span className="text-base text-muted-foreground">
                            {formatDate(r.visitedAt)}
                          </span>
                        )}
                        <span className="text-base text-muted-foreground ml-auto">
                          {r.authorName} 작성
                        </span>
                      </div>
                      {r.sharedContent && (
                        <p className="text-lg text-foreground/90 leading-loose whitespace-pre-wrap">
                          {r.sharedContent}
                        </p>
                      )}
                      {r.privateNotes.map((n) => (
                        <div
                          key={n.id}
                          className="bg-yellow-50 border border-yellow-200 rounded-md p-3 text-base"
                        >
                          <div className="flex items-center gap-2 mb-1">
                            <Lock weight="fill" className="h-4 w-4 text-yellow-600 shrink-0" />
                            <span className="text-sm font-semibold text-yellow-700">비공개</span>
                            <span className="text-sm text-muted-foreground ml-auto">
                              {n.authorName} · {formatDate(n.createdAt.slice(0, 10))}
                            </span>
                          </div>
                          <p className="text-lg text-foreground/90 whitespace-pre-wrap leading-loose">
                            {n.content}
                          </p>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
