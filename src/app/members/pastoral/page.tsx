"use client";

import { useState, useSyncExternalStore, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  Cross,
  ArrowLeft,
  Plus,
  CaretUp,
  CaretDown,
  CaretRight,
  PencilSimple,
  Trash,
  Check,
  X,
  Lock,
  MagnifyingGlass,
} from "@phosphor-icons/react";
import { getMembers, subscribe, getAuthInfo, loadAuthInfo, subscribeAuth, subscribeServerUpdate } from "@/lib/member-store";
import { PASTORAL_SHARED_TEMPLATE } from "@/lib/pastoral-template";

// ─── 타입 정의 ─────────────────────────────────────────────────────────────

interface PrivateNote {
  id: string;
  content: string;
  authorName: string;
  authorUserId: string;
  createdAt: string;
  canEdit: boolean;
  canDelete: boolean;
}

interface PastoralRecord {
  id: string;
  memberId: string;
  visitedAt: string | null;
  sharedContent: string | null;
  authorName: string;
  authorUserId: string;
  createdAt: string;
  updatedAt?: string;
  canEdit: boolean;
  canDelete: boolean;
  privateNotes: PrivateNote[];
}

// ─── 권한 판단 ─────────────────────────────────────────────────────────────

const ALLOWED_GRADES = ["목사", "장로", "집사"];

function hasViewPermission(): boolean {
  const info = getAuthInfo();
  if (!info || !info.authenticated) return false;
  if (info.isAdmin) return true;
  if (info.pastoralAccess !== undefined) return info.pastoralAccess; // 서버 판단 우선
  if (info.roleGrade && ALLOWED_GRADES.includes(info.roleGrade)) return true;
  return false;
}

// 심방 내용 모아보기(digest)=전체 심방기록 열람은 관리자·목사·장로 (2026-12-13 결정).
// 서버(/api/pastoral/digest)가 최종 검증.
function hasDigestPermission(): boolean {
  const info = getAuthInfo();
  if (!info || !info.authenticated) return false;
  if (info.isAdmin) return true;
  return info.roleGrade === "목사" || info.roleGrade === "장로";
}

// ─── 날짜 포맷 ─────────────────────────────────────────────────────────────

function formatDate(iso: string | null): string {
  if (!iso) return "";
  const d = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return iso;
  const [y, m, day] = d.split("-");
  return `${y}년 ${m}월 ${day}일`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

// ─── 월 그룹핑 ─────────────────────────────────────────────────────────────

function monthLabel(isoDate: string | null): string {
  if (!isoDate) return "날짜 미기재";
  const m = /^(\d{4})-(\d{2})/.exec(isoDate);
  if (!m) return "날짜 미기재";
  return `${m[1]}년 ${m[2]}월`;
}

// ─── 비공개 메모 인라인 수정 컴포넌트 ────────────────────────────────────────

function NoteRow({
  note,
  recordId,
  onUpdated,
}: {
  note: PrivateNote;
  recordId: string;
  onUpdated: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note.content);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function saveNote() {
    if (!draft.trim()) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/pastoral/${recordId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noteId: note.id, content: draft.trim() }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { error?: string };
        setError(data.error ?? "저장 실패");
        return;
      }
      setEditing(false);
      onUpdated();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="bg-yellow-50 border border-yellow-200 rounded-md p-3 text-base">
      <div className="flex items-center gap-2 mb-1.5">
        <Lock weight="fill" className="h-5 w-5 text-yellow-600 shrink-0" />
        <span className="text-base font-semibold text-yellow-700">비공개</span>
        <span className="text-base text-muted-foreground ml-auto">{note.authorName} · {formatDate(note.createdAt.slice(0, 10))}</span>
        {note.canEdit && !editing && (
          <button
            type="button"
            onClick={() => { setDraft(note.content); setEditing(true); }}
            className="p-1 rounded hover:bg-yellow-100 text-yellow-600 transition-colors"
          >
            <PencilSimple weight="regular" className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {editing ? (
        <div className="space-y-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={3}
            className="w-full rounded border border-yellow-300 bg-white px-2 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400"
          />
          {error && <p className="text-xs text-destructive">{error}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={saveNote}
              disabled={saving}
              className="flex items-center gap-1 rounded-md bg-yellow-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-yellow-700 disabled:opacity-50 transition-colors"
            >
              <Check weight="bold" className="h-3 w-3" />
              저장
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              <X weight="bold" className="h-3 w-3" />
              취소
            </button>
          </div>
        </div>
      ) : (
        <p className="text-xl text-foreground/90 whitespace-pre-wrap leading-loose">{note.content}</p>
      )}
    </div>
  );
}

// ─── 심방기록 카드 ──────────────────────────────────────────────────────────

function RecordCard({
  record,
  memberName,
  onUpdated,
  onDeleted,
}: {
  record: PastoralRecord;
  memberName: string;
  onUpdated: () => void;
  onDeleted: () => void;
}) {
  const [open, setOpen] = useState(false); // 기본 접힘: 이름·심방일·작성자만 노출
  const [editingShared, setEditingShared] = useState(false);
  const [sharedDraft, setSharedDraft] = useState(record.sharedContent ?? "");
  const [visitedAtDraft, setVisitedAtDraft] = useState(record.visitedAt ?? "");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<{ noteCount: number } | null>(null);

  async function saveShared() {
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/pastoral/${record.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sharedContent: sharedDraft, visitedAt: visitedAtDraft || null }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { error?: string };
        setError(data.error ?? "저장 실패");
        return;
      }
      setEditingShared(false);
      onUpdated();
    } finally {
      setSaving(false);
    }
  }

  async function deleteRecord(force = false) {
    setDeleting(true);
    setError("");
    try {
      const url = `/api/pastoral/${record.id}${force ? "?confirm=1" : ""}`;
      const res = await fetch(url, { method: "DELETE" });
      if (res.status === 409) {
        const data = await res.json().catch(() => ({})) as { noteCount?: number };
        setConfirmDelete({ noteCount: data.noteCount ?? 0 });
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { error?: string };
        setError(data.error ?? "삭제 실패");
        return;
      }
      onDeleted();
    } finally {
      setDeleting(false);
    }
  }

  const isOpen = open || editingShared || !!confirmDelete;

  return (
    <div className="rounded-lg border bg-card">
      {/* 헤더: 접힘 상태엔 이름·심방일·작성자만. 누르면 상세 펼침 */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => !editingShared && setOpen((v) => !v)}
          className="flex flex-1 flex-wrap items-center gap-x-2 gap-y-1 p-4 text-left hover:bg-muted/50 transition-colors rounded-lg"
          aria-expanded={isOpen}
        >
          {isOpen
            ? <CaretDown weight="bold" className="h-6 w-6 shrink-0 text-primary" />
            : <CaretRight weight="bold" className="h-6 w-6 shrink-0 text-muted-foreground" />}
          <span className="font-semibold text-2xl">{memberName}</span>
          {record.visitedAt && (
            <span className="text-lg text-muted-foreground">{formatDate(record.visitedAt)}</span>
          )}
          <span className="text-lg text-muted-foreground">· {record.authorName} 작성</span>
          {!isOpen && record.privateNotes.length > 0 && (
            <Lock weight="fill" className="h-5 w-5 text-amber-500" />
          )}
        </button>
        {isOpen && !editingShared && (record.canEdit || record.canDelete) && (
          <div className="flex items-center gap-1 shrink-0 pr-3">
            {record.canEdit && (
              <button
                type="button"
                onClick={() => {
                  setSharedDraft(record.sharedContent ?? "");
                  setVisitedAtDraft(record.visitedAt ?? "");
                  setEditingShared(true);
                }}
                className="rounded-md p-2 text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
              >
                <PencilSimple weight="regular" className="h-6 w-6" />
              </button>
            )}
            {record.canDelete && (
              <button
                type="button"
                onClick={() => deleteRecord(false)}
                disabled={deleting}
                className="rounded-md p-2 text-muted-foreground hover:text-destructive hover:bg-secondary transition-colors"
              >
                <Trash weight="regular" className="h-6 w-6" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* 상세: 펼쳤을 때만 */}
      {isOpen && (
      <div className="px-4 pb-4 space-y-3">
        <Link
          href={`/members/${record.memberId}`}
          className="inline-block text-base text-primary hover:underline"
        >
          {memberName} 성도 정보 보기
        </Link>

        {/* 공유 내용 */}
        {editingShared ? (
        <div className="space-y-2">
          <input
            type="date"
            value={visitedAtDraft}
            onChange={(e) => setVisitedAtDraft(e.target.value)}
            className="flex h-9 rounded-md border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <textarea
            value={sharedDraft}
            onChange={(e) => setSharedDraft(e.target.value)}
            rows={4}
            className="w-full rounded-md border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={saveShared}
              disabled={saving}
              className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
            >
              <Check weight="bold" className="h-3.5 w-3.5" />
              저장
            </button>
            <button
              type="button"
              onClick={() => setEditingShared(false)}
              className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              <X weight="bold" className="h-3.5 w-3.5" />
              취소
            </button>
          </div>
        </div>
      ) : (
        record.sharedContent
          ? <p className="text-xl text-foreground/90 leading-loose whitespace-pre-wrap">{record.sharedContent}</p>
          : <p className="text-lg text-muted-foreground">공유 심방기록 없음</p>
      )}

      {/* 비공개 메모 */}
      {record.privateNotes.length > 0 && (
        <div className="space-y-2 pt-1">
          {record.privateNotes.map((note) => (
            <NoteRow key={note.id} note={note} recordId={record.id} onUpdated={onUpdated} />
          ))}
        </div>
      )}

      {/* 삭제 확인 다이얼로그 */}
      {confirmDelete && (
        <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 space-y-2">
          <p className="text-sm text-destructive font-medium">
            비공개 메모 {confirmDelete.noteCount}건이 함께 삭제됩니다. 계속할까요?
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => { setConfirmDelete(null); deleteRecord(true); }}
              disabled={deleting}
              className="flex items-center gap-1.5 rounded-md bg-destructive px-3 py-1.5 text-sm font-medium text-white hover:bg-destructive/90 disabled:opacity-50 transition-colors"
            >
              <Trash weight="bold" className="h-3.5 w-3.5" />
              삭제 확정
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(null)}
              className="rounded-md border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              취소
            </button>
          </div>
        </div>
      )}

      {error && !editingShared && !confirmDelete && (
        <p className="text-sm text-destructive">{error}</p>
      )}
      </div>
      )}
    </div>
  );
}

// ─── 새 심방기록 작성 폼 ──────────────────────────────────────────────────────

function AddRecordForm({ onAdded }: { onAdded: () => void }) {
  const members = useSyncExternalStore(subscribe, getMembers, getMembers);
  const [open, setOpen] = useState(false);
  const [memberId, setMemberId] = useState("");
  const [visitedAt, setVisitedAt] = useState(todayIso());
  const [sharedContent, setSharedContent] = useState(PASTORAL_SHARED_TEMPLATE);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const active = [...members]
    .filter((m) => m.memberStatus === "활동")
    .sort((a, b) => a.name.localeCompare(b.name, "ko"));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!memberId) { setError("대상 교인을 선택하세요."); return; }
    if (!sharedContent.trim()) {
      setError("심방 내용을 입력하세요.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/pastoral", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memberId, visitedAt, sharedContent }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { error?: string };
        setError(data.error ?? "저장 실패");
        return;
      }
      setOpen(false);
      setMemberId("");
      setVisitedAt(todayIso());
      setSharedContent(PASTORAL_SHARED_TEMPLATE);
      onAdded();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mb-6">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 rounded-md border bg-background px-4 py-2.5 text-base font-medium hover:bg-secondary transition-colors"
      >
        {open ? <CaretUp weight="bold" className="h-5 w-5" /> : <Plus weight="bold" className="h-5 w-5" />}
        심방기록 추가
        {open ? <CaretUp weight="light" className="h-4 w-4 ml-1 text-muted-foreground" /> : null}
      </button>

      {open && (
        <form
          onSubmit={submit}
          className="mt-3 rounded-lg border bg-card p-4 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">대상 교인</label>
              <select
                value={memberId}
                onChange={(e) => setMemberId(e.target.value)}
                required
                className="flex h-10 w-full rounded-md border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="">교인 선택</option>
                {active.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">심방일</label>
              <input
                type="date"
                value={visitedAt}
                onChange={(e) => setVisitedAt(e.target.value)}
                className="flex h-10 w-full rounded-md border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-sm font-medium">심방 내용</label>
            <p className="text-xs text-muted-foreground">관리자·목사님·장로님이 열람하며, 집사님은 본인이 작성한 기록만 보실 수 있습니다.</p>
            <textarea
              value={sharedContent}
              onChange={(e) => setSharedContent(e.target.value)}
              rows={10}
              placeholder="심방 내용을 입력하세요"
              className="w-full rounded-md border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
            >
              <Check weight="bold" className="h-3.5 w-3.5" />
              {saving ? "저장 중..." : "저장"}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="flex items-center gap-1.5 rounded-md border px-4 py-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              <X weight="bold" className="h-3.5 w-3.5" />
              취소
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

// ─── 메인 페이지 ────────────────────────────────────────────────────────────

export default function PastoralListPage() {
  const members = useSyncExternalStore(subscribe, getMembers, getMembers);
  // authInfo를 useSyncExternalStore로 구독
  const authInfo = useSyncExternalStore(subscribeAuth, getAuthInfo, getAuthInfo);

  const [authLoading, setAuthLoading] = useState(true);
  const [records, setRecords] = useState<PastoralRecord[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState("");
  // 글자 크기 단계: 0=기본, 1=더 크게, 2=더더 크게 (심방 목록 전용, localStorage 저장)
  const [fontScale, setFontScale] = useState(0);
  // 이름·작성자·내용 검색
  const [query, setQuery] = useState("");

  // mount 시 authInfo 로드
  useEffect(() => {
    loadAuthInfo().finally(() => setAuthLoading(false));
  }, []);

  // 저장된 글자 크기 복원
  useEffect(() => {
    const saved = Number(localStorage.getItem("pastoral-font-scale"));
    if (saved === 1 || saved === 2) setFontScale(saved);
  }, []);

  const changeFontScale = (n: number) => {
    setFontScale(n);
    try { localStorage.setItem("pastoral-font-scale", String(n)); } catch { /* 무시 */ }
  };

  const canView = !authLoading && hasViewPermission();

  const fetchRecords = useCallback(async () => {
    setDataLoading(true);
    setDataError("");
    try {
      const res = await fetch("/api/pastoral", { cache: "no-store" });
      if (res.status === 403) {
        setDataError("forbidden");
        return;
      }
      if (!res.ok) {
        setDataError("fetch-error");
        return;
      }
      const data = await res.json() as { records: PastoralRecord[] };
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

  // 실시간 동기화: 다른 기기의 변경(2초 버전 폴링 감지) 시 자동 재조회
  useEffect(() => {
    if (!canView) return;
    return subscribeServerUpdate(() => fetchRecords());
  }, [canView, fetchRecords]);

  // 멤버 이름 조회 헬퍼
  const memberName = useCallback((memberId: string): string => {
    const m = members.find((x) => x.id === memberId);
    return m?.name ?? memberId;
  }, [members]);

  // 이름·작성자·내용 검색 — 공백 무시 부분 일치 (모아보기와 동일 규칙)
  const q = query.trim().replace(/\s+/g, "");
  const visibleRecords = q
    ? records.filter(
        (r) =>
          memberName(r.memberId).replace(/\s+/g, "").includes(q) ||
          r.authorName.replace(/\s+/g, "").includes(q) ||
          (r.sharedContent ?? "").replace(/\s+/g, "").includes(q),
      )
    : records;

  // 월별 그룹핑
  const grouped = new Map<string, PastoralRecord[]>();
  for (const r of visibleRecords) {
    const key = monthLabel(r.visitedAt ?? r.createdAt.slice(0, 10));
    const existing = grouped.get(key);
    if (existing) existing.push(r);
    else grouped.set(key, [r]);
  }

  // ── 로딩 중 ──
  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <p className="text-sm text-muted-foreground">권한 확인 중...</p>
      </div>
    );
  }

  // ── 권한 없음 ──
  if (!authInfo?.authenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm text-center space-y-3">
          <Link href="/" className="inline-block mb-2">
            <Cross weight="fill" className="h-8 w-8 text-primary mx-auto" />
          </Link>
          <h1 className="text-lg font-semibold">심방 목록</h1>
          <p className="text-sm text-muted-foreground">로그인이 필요합니다.</p>
          <Link href="/members" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
            돌아가기
          </Link>
        </div>
      </div>
    );
  }

  if (!canView) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm text-center space-y-3">
          <Link href="/" className="inline-block mb-2">
            <Cross weight="fill" className="h-8 w-8 text-primary mx-auto" />
          </Link>
          <h1 className="text-lg font-semibold">심방 목록</h1>
          <p className="text-sm text-muted-foreground">심방기록 열람 권한이 없습니다.</p>
          <Link href="/members" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
            돌아가기
          </Link>
        </div>
      </div>
    );
  }

  // ── 메인 목록 ──
  return (
    <div className="min-h-screen">
      <header className="border-b bg-background">
        <div className="mx-auto flex h-12 max-w-3xl items-center gap-3 px-4">
          <Link href="/" className="shrink-0">
            <Cross weight="fill" className="h-7 w-7 text-primary" />
          </Link>
          <Link
            href="/members"
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft weight="light" className="h-4 w-4" />
            목록
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <h1 className="text-3xl font-bold">심방 목록</h1>
            {hasDigestPermission() && (
              <Link
                href="/members/pastoral/digest"
                className="rounded-full border px-3 py-1.5 text-base text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
              >
                내용 모아보기
              </Link>
            )}
          </div>
          {!dataLoading && (
            <span className="text-lg text-muted-foreground">총 {visibleRecords.length}건</span>
          )}
        </div>

        {/* 글자 크기 조정 — 목사·장로님 가독성 (선택이 이 기기에 저장됨) */}
        <div className="mb-5 flex flex-wrap items-center gap-2">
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

        {/* 검색 — 고령 사용자 가독성: 크게 (모아보기와 동일) */}
        <div className="relative mb-5">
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

        {/* 새 기록 추가 폼 */}
        <AddRecordForm onAdded={fetchRecords} />

        {/* 로딩 */}
        {dataLoading && (
          <div className="py-12 text-center text-sm text-muted-foreground">불러오는 중...</div>
        )}

        {/* 에러 */}
        {!dataLoading && dataError === "forbidden" && (
          <div className="py-12 text-center text-sm text-muted-foreground">
            서버에서 열람 권한이 없다고 응답했습니다.
          </div>
        )}
        {!dataLoading && dataError === "fetch-error" && (
          <div className="py-12 text-center text-sm text-destructive">
            데이터를 불러오지 못했습니다.{" "}
            <button type="button" onClick={fetchRecords} className="underline hover:text-destructive/80">
              다시 시도
            </button>
          </div>
        )}

        {/* 기록 목록 */}
        {!dataLoading && !dataError && visibleRecords.length === 0 && (
          <div className="py-12 text-center text-base text-muted-foreground">
            {q ? "검색 결과가 없습니다." : "심방 기록이 없습니다."}
          </div>
        )}

        {!dataLoading && !dataError && visibleRecords.length > 0 && (
          <div
            className="space-y-8"
            style={fontScale > 0 ? { zoom: fontScale === 1 ? 1.2 : 1.45 } : undefined}
          >
            {Array.from(grouped.entries()).map(([month, recs]) => (
              <div key={month}>
                {/* 월 구분선 */}
                <div className="flex items-center gap-2 mb-3">
                  <span className="text-lg font-semibold text-muted-foreground">{month}</span>
                  <span className="text-base text-muted-foreground/70 bg-muted rounded-full px-2.5 py-0.5">
                    {recs.length}건
                  </span>
                  <div className="flex-1 h-px bg-border" />
                </div>

                <div className="space-y-3">
                  {recs.map((record) => (
                    <RecordCard
                      key={record.id}
                      record={record}
                      memberName={memberName(record.memberId)}
                      onUpdated={fetchRecords}
                      onDeleted={fetchRecords}
                    />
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
