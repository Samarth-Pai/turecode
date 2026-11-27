"use client";

import {
  BookOpen,
  CheckCircle2,
  Copy,
  Globe,
  Layers,
  Link2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Share2,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import React, { Suspense, useCallback, useEffect, useState } from "react";
import { LatexText } from "@/components/LatexText";
import { DslQuestionStudio } from "@/components/DslQuestionStudio";
import { LeaderboardPanel } from "@/components/LeaderboardPanel";
import { McqQuestionModal } from "@/components/McqQuestionModal";
import { ModeratorSubmissionsFeed } from "@/components/ModeratorSubmissionsFeed";
import { PlatformQuestionBank } from "@/components/PlatformQuestionBank";
import { QuestionAccessModal } from "@/components/QuestionAccessModal";
import { useUser } from "@/components/UserContext";
import { recordServerTime, useSyncedNow } from "@/lib/server-clock";
import {
  canEditQuestion,
  canManageContest,
  getQuestionSummary,
  getRoundStatus,
  isGlobalQuestion,
  type CodingQuestion,
  type Contest,
  type ContestVisibility,
  type MCQQuestion,
  type Question,
  type Round,
} from "@/lib/types";

function toLocalInputValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function RoundEditorCard({
  contestId,
  round,
  questionBank,
  serverNowMs,
  currentUserId,
  isAdmin,
  onUpdated,
  onOpenNewMcq,
  onEditMcq,
  onOpenNewCoding,
  onEditCoding,
  onOpenAccess,
}: {
  contestId: string;
  round: Round;
  questionBank: Question[];
  serverNowMs: number;
  currentUserId?: string;
  isAdmin: boolean;
  onUpdated: () => void;
  onOpenNewMcq: (roundId: string, sectionId?: string, sectionTitle?: string) => void;
  onEditMcq: (
    roundId: string,
    question: MCQQuestion,
    sectionId?: string,
    sectionTitle?: string
  ) => void;
  onOpenNewCoding: (roundId: string) => void;
  onEditCoding: (roundId: string, question: CodingQuestion) => void;
  onOpenAccess: (question: Question) => void;
}) {
  const [startLocal, setStartLocal] = useState(toLocalInputValue(round.startTime));
  const [endLocal, setEndLocal] = useState(toLocalInputValue(round.endTime));
  const [duration, setDuration] = useState(round.durationMinutes);
  const [librarySearch, setLibrarySearch] = useState("");
  const [librarySourceFilter, setLibrarySourceFilter] = useState<
    "all" | "global" | "mine" | "shared"
  >("all");
  const [targetSectionForImport, setTargetSectionForImport] = useState<string>(
    round.sections?.[0]?.id ?? ""
  );
  const [newSectionTitle, setNewSectionTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  const status = getRoundStatus(round, serverNowMs);
  const qMap = new Map(questionBank.map((q) => [q.id, q]));
  const assignedQuestions = round.questionIds
    .map((id) => qMap.get(id))
    .filter((q): q is Question => Boolean(q));

  const unassignedOfRoundType = questionBank.filter((q) => {
    if (q.kind !== round.type) return false;
    if (round.questionIds.includes(q.id)) return false;
    if (librarySourceFilter === "global" && !isGlobalQuestion(q)) return false;
    if (librarySourceFilter === "mine" && q.ownerId !== currentUserId) return false;
    if (
      librarySourceFilter === "shared" &&
      (isGlobalQuestion(q) || q.ownerId === currentUserId)
    ) {
      return false;
    }
    return true;
  });

  const matchingLibraryQuestions = librarySearch.trim()
    ? unassignedOfRoundType.filter((q) => {
        const term = librarySearch.trim().toLowerCase();
        return getQuestionSummary(q, 160).toLowerCase().includes(term);
      })
    : unassignedOfRoundType.slice(0, 8);

  const patchRound = async (payload: Record<string, unknown>, msg?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/contests/${contestId}/rounds/${round.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error || "Update failed");
      } else {
        if (data.round) {
          setStartLocal(toLocalInputValue(data.round.startTime));
          setEndLocal(toLocalInputValue(data.round.endTime));
          setDuration(data.round.durationMinutes);
        }
        if (msg) setNotice(msg);
        onUpdated();
      }
    } finally {
      setBusy(false);
    }
  };

  const deleteRound = async () => {
    setBusy(true);
    try {
      await fetch(`/api/contests/${contestId}/rounds/${round.id}`, {
        method: "DELETE",
      });
      onUpdated();
    } finally {
      setBusy(false);
    }
  };

  const renderSourceBadge = (q: Question) => {
    if (isGlobalQuestion(q)) {
      return (
        <span className="inline-flex items-center gap-1 rounded-[2px] bg-[#22C55E]/20 px-2 py-0.5 font-cinzel text-[9px] font-semibold uppercase text-[#22C55E]">
          <Globe className="h-2.5 w-2.5" />
          Global
        </span>
      );
    }
    if (q.ownerId === currentUserId) {
      return (
        <span className="inline-flex items-center gap-1 rounded-[2px] bg-[#CA8A04]/20 px-2 py-0.5 font-cinzel text-[9px] font-semibold uppercase text-[#CA8A04]">
          Mine
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#462E22] bg-[#2A1810] px-2 py-0.5 font-cinzel text-[9px] font-semibold uppercase text-[#BFA98A]">
        Shared {q.ownerName ? `by ${q.ownerName}` : ""}
      </span>
    );
  };

  return (
    <div className="rounded-[4px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-6 space-y-5 shadow-[0_4px_16px_rgba(202,138,4,0.2)] font-spectral text-[#F5E6D3]">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#462E22] pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-[2px] border px-2 py-0.5 font-cinzel text-[10px] font-bold uppercase tracking-[1px] ${
                round.type === "coding"
                  ? "border-[#CA8A04]/50 bg-[#CA8A04]/15 text-[#CA8A04]"
                  : "border-[#462E22] bg-[#2A1810] text-[#F5E6D3]"
              }`}
            >
              {round.type} Round
            </span>
            <span
              className={`rounded-[2px] px-2.5 py-0.5 font-cinzel text-[10px] font-bold uppercase tracking-[1px] ${
                status === "ACTIVE"
                  ? "bg-[#22C55E]/20 text-[#22C55E]"
                  : status === "UPCOMING"
                  ? "bg-[#CA8A04]/20 text-[#CA8A04]"
                  : "bg-[#991B1B]/25 text-[#F87171]"
              }`}
            >
              {status}
            </span>
            <h3 className="font-cinzel text-lg font-bold text-[#F5E6D3]">
              {round.title}
            </h3>
          </div>
          {round.description && (
            <p className="font-spectral text-xs text-[#BFA98A]">{round.description}</p>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Link
            href={`/contests/${contestId}/rounds/${round.id}`}
            className="rounded-[4px] border border-[#462E22] bg-[#2A1810] px-3 py-1.5 font-cinzel text-xs font-semibold uppercase tracking-[0.5px] text-[#F5E6D3] hover:border-[#CA8A04] transition-colors duration-300"
          >
            Preview Round →
          </Link>
          <button
            type="button"
            disabled={busy}
            onClick={deleteRound}
            className="rounded-[4px] border border-[#B91C1C]/70 bg-[#991B1B]/20 px-3 py-1.5 font-cinzel text-xs font-semibold uppercase tracking-[0.5px] text-[#FCA5A5] hover:bg-[#991B1B]/35 transition-colors duration-300 cursor-pointer"
          >
            Delete Round
          </button>
        </div>
      </div>

      {/* Schedule Editor */}
      <div className="rounded-[4px] border border-[#462E22] bg-[#110A07] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-cinzel text-xs font-bold uppercase tracking-[1px] text-[#CA8A04]">
              Round Schedule &amp; Timing
            </h4>
            <p className="font-fira text-[11px] text-[#BFA98A] mt-0.5">
              {new Date(round.startTime).toLocaleString()} →{" "}
              {new Date(round.endTime).toLocaleString()} ({round.durationMinutes} mins)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                patchRound({ schedulePreset: "start_now" }, "Schedule set: Live Now (24h)")
              }
              className="rounded-[2px] border border-[#22C55E]/40 bg-[#22C55E]/15 px-2.5 py-1 font-cinzel text-[10px] font-bold uppercase text-[#22C55E] hover:bg-[#22C55E]/25 cursor-pointer"
            >
              Go Live Now (24h)
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                patchRound(
                  { schedulePreset: "upcoming_tomorrow" },
                  "Schedule set: Upcoming Tomorrow"
                )
              }
              className="rounded-[2px] border border-[#CA8A04]/50 bg-[#CA8A04]/15 px-2.5 py-1 font-cinzel text-[10px] font-bold uppercase text-[#CA8A04] hover:bg-[#CA8A04]/25 cursor-pointer"
            >
              Schedule Tomorrow
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                patchRound({ schedulePreset: "end_now" }, "Schedule set: Ended")
              }
              className="rounded-[2px] border border-[#462E22] bg-[#1D110B] px-2.5 py-1 font-cinzel text-[10px] font-semibold uppercase text-[#BFA98A] hover:border-[#CA8A04] hover:text-[#F5E6D3] cursor-pointer"
            >
              End Round Now
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-4 items-end">
          <div>
            <label className="block font-cinzel text-[10px] uppercase text-[#BFA98A] mb-1">
              Start Time
            </label>
            <input
              type="datetime-local"
              value={startLocal}
              onChange={(e) => setStartLocal(e.target.value)}
              className="w-full rounded-[4px] border border-[#462E22] bg-[#1D110B] px-2.5 py-1.5 font-fira text-xs text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
            />
          </div>
          <div>
            <label className="block font-cinzel text-[10px] uppercase text-[#BFA98A] mb-1">
              End Time
            </label>
            <input
              type="datetime-local"
              value={endLocal}
              onChange={(e) => setEndLocal(e.target.value)}
              className="w-full rounded-[4px] border border-[#462E22] bg-[#1D110B] px-2.5 py-1.5 font-fira text-xs text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
            />
          </div>
          <div>
            <label className="block font-cinzel text-[10px] uppercase text-[#BFA98A] mb-1">
              Duration (mins)
            </label>
            <input
              type="number"
              min={5}
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value) || 30)}
              className="w-full rounded-[4px] border border-[#462E22] bg-[#1D110B] px-2.5 py-1.5 font-fira text-xs text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              patchRound(
                {
                  startTime: new Date(startLocal).toISOString(),
                  endTime: new Date(endLocal).toISOString(),
                  durationMinutes: duration,
                },
                "Round schedule saved."
              )
            }
            className="rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-3 py-2 font-cinzel text-xs font-bold uppercase text-[#110A07] hover:bg-[#B8780A] disabled:opacity-35 cursor-pointer"
          >
            Save Schedule
          </button>
        </div>
      </div>

      {/* Question Library Picker (Global + Mine + Shared) */}
      <div className="rounded-[4px] border border-[#462E22] bg-[#160C08] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[#CA8A04]" />
            <span className="font-cinzel text-xs font-bold uppercase tracking-[0.8px] text-[#F5E6D3]">
              Include Questions from Library (Global / Mine / Shared)
            </span>
          </div>
          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            className="font-cinzel text-[11px] font-semibold uppercase tracking-[0.6px] text-[#CA8A04] hover:underline cursor-pointer"
          >
            {pickerOpen
              ? "Hide Library Picker"
              : `Browse ${unassignedOfRoundType.length} Available ${round.type.toUpperCase()} Question(s)`}
          </button>
        </div>

        {pickerOpen && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#CA8A04]" />
                <input
                  value={librarySearch}
                  onChange={(e) => setLibrarySearch(e.target.value)}
                  placeholder={`Search Global Library, your questions, or shared ${round.type}s...`}
                  className="h-8 w-full rounded-[4px] border border-[#462E22] bg-[#110A07] pl-8 pr-3 font-spectral text-xs text-[#F5E6D3] placeholder:text-[#BFA98A]/50 focus:border-[#CA8A04] focus:outline-none"
                />
              </div>

              <select
                value={librarySourceFilter}
                onChange={(e) =>
                  setLibrarySourceFilter(
                    e.target.value as "all" | "global" | "mine" | "shared"
                  )
                }
                className="h-8 rounded-[4px] border border-[#462E22] bg-[#110A07] px-2.5 font-spectral text-xs text-[#F5E6D3]"
              >
                <option value="all">All Accessible</option>
                <option value="global">Global Library</option>
                <option value="mine">My Questions</option>
                <option value="shared">Shared With Me</option>
              </select>

              {round.type === "mcq" && round.sections && round.sections.length > 0 && (
                <select
                  value={targetSectionForImport}
                  onChange={(e) => setTargetSectionForImport(e.target.value)}
                  className="h-8 rounded-[4px] border border-[#462E22] bg-[#110A07] px-2.5 font-spectral text-xs text-[#F5E6D3]"
                >
                  {round.sections.map((s) => (
                    <option key={s.id} value={s.id}>
                      Add to: {s.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {matchingLibraryQuestions.length === 0 ? (
              <div className="font-spectral text-xs text-[#BFA98A]/75 py-2">
                No unassigned {round.type} questions match your filter.
              </div>
            ) : (
              <div className="divide-y divide-[#462E22] rounded-[4px] border border-[#462E22] bg-[#110A07] max-h-60 overflow-y-auto">
                {matchingLibraryQuestions.map((q) => (
                  <div
                    key={q.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2">
                      <span className="font-spectral text-xs font-semibold text-[#F5E6D3] line-clamp-1">
                        {getQuestionSummary(q, 85)}
                      </span>
                      <span className="rounded-[2px] border border-[#462E22] bg-[#1D110B] px-1.5 py-0.5 font-cinzel text-[9px] uppercase text-[#BFA98A]">
                        {q.difficulty}
                      </span>
                      <span className="font-fira text-[11px] text-[#22C55E]">
                        {q.points} pts
                      </span>
                      {renderSourceBadge(q)}
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        patchRound(
                          {
                            action: "add_question",
                            questionId: q.id,
                            ...(round.type === "mcq" && targetSectionForImport
                              ? { sectionId: targetSectionForImport }
                              : {}),
                          },
                          `Added "${getQuestionSummary(q, 45)}" to round.`
                        )
                      }
                      className="rounded-[4px] border border-[#22C55E]/40 bg-[#22C55E]/15 px-2.5 py-1 font-cinzel text-[10px] font-bold uppercase text-[#22C55E] hover:bg-[#22C55E]/25 cursor-pointer"
                    >
                      + Include
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Round Assigned Questions */}
      {round.type === "mcq" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-cinzel text-xs font-bold uppercase tracking-[1px] text-[#BFA98A] flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-[#CA8A04]" />
              MCQ Sections ({round.sections?.length ?? 0}) •{" "}
              {assignedQuestions.length} Questions
            </h4>

            <div className="flex flex-wrap items-center gap-2">
              <input
                value={newSectionTitle}
                onChange={(e) => setNewSectionTitle(e.target.value)}
                placeholder="New Section Title (e.g. DBMS)"
                className="rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 py-1.5 font-spectral text-xs text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none w-52"
              />
              <button
                type="button"
                disabled={busy || !newSectionTitle.trim()}
                onClick={async () => {
                  const title = newSectionTitle.trim();
                  if (!title) return;
                  await patchRound(
                    { action: "add_section", sectionTitle: title },
                    `Added section "${title}".`
                  );
                  setNewSectionTitle("");
                }}
                className="inline-flex items-center gap-1 rounded-[4px] border border-[#CA8A04]/60 bg-[#2A1810] px-3 py-1.5 font-cinzel text-xs font-semibold uppercase text-[#CA8A04] hover:border-[#DAA520] disabled:opacity-40 cursor-pointer"
              >
                <Plus className="h-3 w-3" /> Add Section
              </button>
            </div>
          </div>

          {(!round.sections || round.sections.length === 0) &&
          assignedQuestions.length === 0 ? (
            <div className="rounded-[4px] border border-dashed border-[#462E22] p-5 text-center font-spectral text-xs text-[#BFA98A]">
              No sections created yet. Add a section above to create or include MCQs.
            </div>
          ) : (
            <div className="space-y-3">
              {(round.sections && round.sections.length > 0
                ? round.sections
                : [
                    {
                      id: "default-sec",
                      title: "All Questions",
                      questionIds: round.questionIds,
                    },
                  ]
              ).map((sec) => {
                const secQuestions = sec.questionIds
                  .map((id) => qMap.get(id))
                  .filter((q): q is Question => Boolean(q));

                return (
                  <div
                    key={sec.id}
                    className="rounded-[4px] border border-[#462E22] bg-[#110A07] overflow-hidden"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#462E22] bg-[#160C08] px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="font-cinzel text-xs font-bold text-[#CA8A04]">
                          {sec.title}
                        </span>
                        <span className="rounded-[2px] border border-[#462E22] bg-[#110A07] px-2 py-0.5 font-fira text-[10px] text-[#BFA98A]">
                          {secQuestions.length} MCQ{secQuestions.length === 1 ? "" : "s"}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenNewMcq(
                              round.id,
                              sec.id === "default-sec" ? undefined : sec.id,
                              sec.title
                            )
                          }
                          className="rounded-[4px] border border-[#CA8A04]/50 bg-[#2A1810] px-2.5 py-1 font-cinzel text-[10px] font-semibold uppercase text-[#CA8A04] hover:border-[#DAA520] cursor-pointer"
                        >
                          + Add MCQ Set
                        </button>
                        {sec.id !== "default-sec" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              patchRound(
                                { action: "delete_section", sectionId: sec.id },
                                `Deleted section "${sec.title}".`
                              )
                            }
                            title="Delete section"
                            className="rounded-[4px] border border-[#B91C1C]/60 bg-[#991B1B]/15 p-1 text-[#FCA5A5] hover:bg-[#991B1B]/30 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {secQuestions.length === 0 ? (
                      <div className="p-3 text-center font-spectral text-xs text-[#BFA98A]/70">
                        No MCQs in this section yet. Click &ldquo;+ Add MCQ Set&rdquo; or include questions from the Library Picker above.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#462E22]/60">
                        {secQuestions.map((q, idx) => {
                          const canShare = q.ownerId === currentUserId || isAdmin;
                          const canEdit = canEditQuestion(
                            currentUserId
                              ? {
                                  id: currentUserId,
                                  role: isAdmin ? "moderator" : "participant",
                                }
                              : null,
                            q
                          );
                          return (
                            <div
                              key={q.id}
                              className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                            >
                              <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2">
                                <span className="font-fira text-xs font-bold text-[#CA8A04]">
                                  Q{idx + 1}.
                                </span>
                                <span className="font-spectral text-sm text-[#F5E6D3] line-clamp-1">
                                  <LatexText
                                    text={q.kind === "mcq" ? q.prompt : q.title}
                                  />
                                </span>
                                <span className="rounded-[2px] border border-[#462E22] bg-[#1D110B] px-2 py-0.5 font-cinzel text-[10px] font-semibold uppercase text-[#BFA98A]">
                                  {q.difficulty}
                                </span>
                                <span className="font-fira text-xs text-[#22C55E]">
                                  {q.points} pts
                                </span>
                                {renderSourceBadge(q)}
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {canShare && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenAccess(q)}
                                    className="inline-flex items-center gap-1 rounded-[4px] border border-[#462E22] bg-[#1D110B] px-2 py-1 font-cinzel text-[10px] font-semibold uppercase text-[#F5E6D3] hover:border-[#CA8A04] cursor-pointer"
                                  >
                                    <Share2 className="h-3 w-3 text-[#CA8A04]" />
                                    Access
                                  </button>
                                )}
                                {q.kind === "mcq" && canEdit && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      onEditMcq(
                                        round.id,
                                        q,
                                        sec.id === "default-sec"
                                          ? undefined
                                          : sec.id,
                                        sec.title
                                      )
                                    }
                                    className="inline-flex items-center gap-1 rounded-[4px] border border-[#CA8A04]/60 bg-[#2A1810] px-2.5 py-1 font-cinzel text-[10px] font-semibold uppercase text-[#CA8A04] hover:border-[#DAA520] cursor-pointer"
                                  >
                                    <Pencil className="h-3 w-3" />
                                    Edit
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    patchRound(
                                      { action: "remove_question", questionId: q.id },
                                      "Removed MCQ from round."
                                    )
                                  }
                                  className="rounded-[4px] border border-[#B91C1C]/70 bg-[#991B1B]/20 px-2.5 py-1 font-cinzel text-[10px] font-semibold uppercase text-[#FCA5A5] hover:bg-[#991B1B]/35 cursor-pointer"
                                >
                                  Remove
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-cinzel text-xs font-bold uppercase tracking-[1px] text-[#BFA98A]">
              Assigned Coding Problems ({assignedQuestions.length})
            </h4>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenNewCoding(round.id)}
                className="rounded-[4px] border border-[#CA8A04]/50 bg-[#2A1810] px-2.5 py-1 font-cinzel text-[10px] font-semibold uppercase text-[#CA8A04] hover:border-[#DAA520] cursor-pointer"
              >
                + New Coding Problem
              </button>
              <Link
                href={`/moderator?contestId=${contestId}&tab=bank`}
                className="font-cinzel text-[11px] font-semibold uppercase text-[#BFA98A] hover:text-[#CA8A04] hover:underline"
              >
                Open Question Library →
              </Link>
            </div>
          </div>

          {assignedQuestions.length === 0 ? (
            <div className="rounded-[4px] border border-dashed border-[#462E22] p-5 text-center font-spectral text-xs text-[#BFA98A]">
              No coding problems assigned yet. Click &ldquo;+ New Coding Problem&rdquo; or open
              the Library Picker above to include problems from the Global Library, your
              questions, or shared problems.
            </div>
          ) : (
            <div className="divide-y divide-[#462E22] rounded-[4px] border border-[#462E22] bg-[#110A07]">
              {assignedQuestions.map((q, idx) => {
                const canShare = q.ownerId === currentUserId || isAdmin;
                const canEdit = canEditQuestion(
                  currentUserId
                    ? {
                        id: currentUserId,
                        role: isAdmin ? "moderator" : "participant",
                      }
                    : null,
                  q
                );
                return (
                  <div
                    key={q.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-fira text-xs text-[#BFA98A]">
                        Q{idx + 1}.
                      </span>
                      <span className="font-cinzel text-sm font-semibold text-[#F5E6D3]">
                        {getQuestionSummary(q)}
                      </span>
                      <span className="rounded-[2px] border border-[#462E22] bg-[#1D110B] px-2 py-0.5 font-cinzel text-[10px] font-semibold uppercase text-[#BFA98A]">
                        {q.difficulty}
                      </span>
                      <span className="font-fira text-xs text-[#22C55E]">
                        {q.points} pts
                      </span>
                      {renderSourceBadge(q)}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {canShare && (
                        <button
                          type="button"
                          onClick={() => onOpenAccess(q)}
                          className="inline-flex items-center gap-1 rounded-[4px] border border-[#462E22] bg-[#1D110B] px-2.5 py-1 font-cinzel text-[10px] font-semibold uppercase text-[#F5E6D3] hover:border-[#CA8A04] cursor-pointer"
                        >
                          <Share2 className="h-3 w-3 text-[#CA8A04]" />
                          Access
                        </button>
                      )}
                      {q.kind === "coding" && canEdit && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onEditCoding(round.id, q)}
                          className="inline-flex items-center gap-1 rounded-[4px] border border-[#CA8A04]/60 bg-[#2A1810] px-2.5 py-1 font-cinzel text-[10px] font-semibold uppercase text-[#CA8A04] hover:border-[#DAA520] cursor-pointer"
                        >
                          <Pencil className="h-3 w-3" />
                          Edit
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          patchRound(
                            { action: "remove_question", questionId: q.id },
                            `Removed "${getQuestionSummary(q)}" from round.`
                          )
                        }
                        className="rounded-[4px] border border-[#B91C1C]/70 bg-[#991B1B]/20 px-2.5 py-1 font-cinzel text-[11px] font-semibold uppercase text-[#FCA5A5] hover:bg-[#991B1B]/35 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {notice && (
        <div className="rounded-[4px] border border-[#22C55E]/40 bg-[#22C55E]/10 px-3 py-2 font-spectral text-xs font-medium text-[#22C55E]">
          {notice}
        </div>
      )}
    </div>
  );
}

function ModeratorContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { currentUser, loading: authLoading } = useUser();

  const urlContestId = searchParams.get("contestId") || "";
  const openNewContestFromUrl = searchParams.get("newContest") === "1";
  const rawUrlTab = searchParams.get("tab");
  const normalizedUrlTab: "rounds" | "bank" | "submissions" | "leaderboard" =
    rawUrlTab === "bank" || rawUrlTab === "dsl"
      ? "bank"
      : rawUrlTab === "submissions"
      ? "submissions"
      : rawUrlTab === "leaderboard"
      ? "leaderboard"
      : "rounds";

  const [tabOverride, setTabOverride] = useState<{
    forUrlTab: string | null;
    value: "rounds" | "bank" | "submissions" | "leaderboard";
  } | null>(null);

  const tab =
    tabOverride && tabOverride.forUrlTab === rawUrlTab
      ? tabOverride.value
      : normalizedUrlTab;

  const setTab = (next: "rounds" | "bank" | "submissions" | "leaderboard") => {
    setTabOverride({ forUrlTab: rawUrlTab, value: next });
  };

  const [contests, setContests] = useState<Contest[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [selectedContestId, setSelectedContestId] = useState(() => {
    if (urlContestId) return urlContestId;
    if (typeof window !== "undefined") {
      return window.localStorage.getItem("turecode_active_contest_id") || "";
    }
    return "";
  });
  const [loading, setLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const serverNowMs = useSyncedNow(clockOffsetMs);

  const isAdmin = currentUser?.role === "moderator";
  const managedContests = contests.filter((c) => canManageContest(currentUser, c));

  const effectiveContestId = urlContestId || selectedContestId;
  const activeContest =
    managedContests.find((c) => c.id === effectiveContestId) ?? managedContests[0];

  const [manualShowNewContest, setManualShowNewContest] = useState(false);
  const showNewContest = manualShowNewContest || openNewContestFromUrl;
  const setShowNewContest = (open: boolean) => {
    setManualShowNewContest(open);
    if (!open && openNewContestFromUrl) {
      router.replace(
        activeContest
          ? `/moderator?contestId=${activeContest.id}&tab=${tab}`
          : "/moderator"
      );
    }
  };

  const [newContestTitle, setNewContestTitle] = useState("");
  const [newContestDesc, setNewContestDesc] = useState("");
  const [newContestJoinCode, setNewContestJoinCode] = useState("");
  const [newContestVisibility, setNewContestVisibility] =
    useState<ContestVisibility>("private");
  const [newContestStrict, setNewContestStrict] = useState(false);

  const [showNewRound, setShowNewRound] = useState(false);
  const [newRoundTitle, setNewRoundTitle] = useState("");
  const [newRoundDesc, setNewRoundDesc] = useState("");
  const [newRoundType, setNewRoundType] = useState<"mcq" | "coding">("coding");
  const [newRoundDuration, setNewRoundDuration] = useState(60);
  const [newRoundStartLocal, setNewRoundStartLocal] = useState("");
  const [newRoundEndLocal, setNewRoundEndLocal] = useState("");

  const [mcqModalTarget, setMcqModalTarget] = useState<{
    contestId?: string;
    roundId?: string;
    sectionId?: string;
    sectionTitle?: string;
    editingQuestion?: MCQQuestion;
  } | null>(null);
  const [codingModalTarget, setCodingModalTarget] = useState<{
    contestId?: string;
    roundId?: string;
    editingQuestion?: CodingQuestion;
  } | null>(null);
  const [accessModalQuestion, setAccessModalQuestion] = useState<Question | null>(
    null
  );

  const [editingContestMeta, setEditingContestMeta] = useState(false);
  const [editContestTitle, setEditContestTitle] = useState("");
  const [editContestDesc, setEditContestDesc] = useState("");
  const [savingContestMeta, setSavingContestMeta] = useState(false);
  const [confirmDeleteContest, setConfirmDeleteContest] = useState(false);
  const [deletingContest, setDeletingContest] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/contests?includeQuestions=1", {
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.serverNow === "number") {
          setClockOffsetMs(recordServerTime(data.serverNow));
        }
        setContests(data.contests || []);
        setQuestions(data.questions || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    let active = true;
    fetch("/api/contests?includeQuestions=1", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (typeof data.serverNow === "number") {
          setClockOffsetMs(recordServerTime(data.serverNow));
        }
        setContests(data.contests || []);
        setQuestions(data.questions || []);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [currentUser]);

  useEffect(() => {
    if (activeContest?.id && typeof window !== "undefined") {
      window.localStorage.setItem("turecode_active_contest_id", activeContest.id);
    }
  }, [activeContest?.id]);

  const handleCreateContest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    const res = await fetch("/api/contests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: newContestTitle,
        description: newContestDesc,
        joinCode: newContestJoinCode,
        visibility: isAdmin ? newContestVisibility : "private",
        strictMode: newContestStrict,
        rounds: [],
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setNewContestTitle("");
      setNewContestDesc("");
      setNewContestJoinCode("");
      setNewContestStrict(false);
      setManualShowNewContest(false);
      await loadAll();
      setSelectedContestId(data.contest.id);
      router.push(`/moderator?contestId=${data.contest.id}&tab=rounds`);
    }
  };

  const handleSaveContestMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeContest || !editContestTitle.trim()) return;
    setSavingContestMeta(true);
    try {
      const res = await fetch(`/api/contests/${activeContest.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: editContestTitle.trim(),
          description: editContestDesc.trim(),
        }),
      });
      if (res.ok) {
        setEditingContestMeta(false);
        await loadAll();
      }
    } finally {
      setSavingContestMeta(false);
    }
  };

  const handleDeleteContest = async () => {
    if (!activeContest) return;
    setDeletingContest(true);
    try {
      const res = await fetch(`/api/contests/${activeContest.id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setConfirmDeleteContest(false);
        if (typeof window !== "undefined") {
          window.localStorage.removeItem("turecode_active_contest_id");
        }
        router.push("/contests");
      }
    } finally {
      setDeletingContest(false);
    }
  };

  const patchActiveContest = async (payload: Record<string, unknown>) => {
    if (!activeContest) return;
    const res = await fetch(`/api/contests/${activeContest.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) await loadAll();
  };

  const handleCreateRound = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeContest) return;
    const res = await fetch(`/api/contests/${activeContest.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "add_round",
        roundTitle: newRoundTitle,
        roundDescription: newRoundDesc,
        type: newRoundType,
        durationMinutes: newRoundDuration,
        startTime: newRoundStartLocal
          ? new Date(newRoundStartLocal).toISOString()
          : undefined,
        endTime: newRoundEndLocal
          ? new Date(newRoundEndLocal).toISOString()
          : undefined,
        questionIds: [],
      }),
    });
    if (res.ok) {
      setNewRoundTitle("");
      setNewRoundDesc("");
      setNewRoundStartLocal("");
      setNewRoundEndLocal("");
      setShowNewRound(false);
      await loadAll();
    }
  };

  const copyValue = (key: string, val: string) => {
    navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  if (!authLoading && !currentUser) {
    return (
      <main className="mx-auto max-w-lg p-12 text-center font-spectral text-[#F5E6D3]">
        <div className="rounded-[4px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-8 space-y-4 shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
          <h1 className="font-cinzel text-xl font-bold text-[#F5E6D3]">
            Sign In Required
          </h1>
          <p className="font-spectral text-sm text-[#BFA98A]">
            Sign in to host private contests, configure schedules, and create or share questions.
          </p>
          <Link
            href="/login?redirect=/moderator"
            className="inline-block rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-5 py-2.5 font-cinzel text-xs font-bold uppercase tracking-[0.8px] text-[#110A07]"
          >
            Sign In / Create Account
          </Link>
        </div>
      </main>
    );
  }

  const inviteUrl =
    typeof window !== "undefined" && activeContest?.inviteToken
      ? `${window.location.origin}/invite/${activeContest.inviteToken}`
      : "";

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 space-y-6 font-spectral text-[#F5E6D3]">
      {loading && contests.length === 0 && questions.length === 0 ? (
        <div className="rounded-[4px] border border-[#462E22] bg-[#1D110B] p-12 text-center font-spectral text-sm text-[#BFA98A]">
          Loading Contest Studio...
        </div>
      ) : tab === "bank" ? (
        <PlatformQuestionBank
          questions={questions}
          activeContestId={activeContest?.id}
          onUpdated={() => {
            loadAll();
            setRefreshTick((t) => t + 1);
          }}
        />
      ) : activeContest ? (
        <>
          {managedContests.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[#462E22] bg-[#160C08] px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-cinzel text-[11px] font-semibold uppercase tracking-[0.8px] text-[#BFA98A]">
                  Selected Contest:
                </span>
                <select
                  value={activeContest.id}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedContestId(nextId);
                    router.push(`/moderator?contestId=${nextId}&tab=${tab}`);
                  }}
                  className="rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 py-1.5 font-spectral text-xs font-semibold text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
                >
                  {managedContests.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.visibility === "private" ? "Private" : "Public"})
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  setNewContestVisibility(isAdmin ? "public" : "private");
                  setShowNewContest(true);
                }}
                className="inline-flex items-center gap-1 rounded-[4px] border border-[#CA8A04]/60 bg-[#2A1810] px-3 py-1 font-cinzel text-[11px] font-semibold uppercase text-[#CA8A04] hover:border-[#DAA520] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                New Contest
              </button>
            </div>
          )}

          {/* Selected Contest Management Header */}
          <div className="rounded-[4px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-6 shadow-[0_4px_16px_rgba(202,138,4,0.2)] space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5 flex-1 min-w-[260px]">
                <div className="flex flex-wrap items-center gap-2 font-cinzel text-[11px] uppercase tracking-[1px] text-[#BFA98A]">
                  <Link href="/contests" className="hover:text-[#CA8A04] transition-colors">
                    ← Contests
                  </Link>
                  <span>/</span>
                  <span className="text-[#CA8A04]">Contest Studio</span>
                  {activeContest.visibility === "private" ? (
                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#462E22] bg-[#2A1810] px-2 py-0.5 text-[10px] text-[#BFA98A]">
                      <Lock className="h-2.5 w-2.5" />
                      Private (Invite Only)
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-[2px] bg-[#22C55E]/20 px-2 py-0.5 text-[10px] text-[#22C55E]">
                      <Globe className="h-2.5 w-2.5" />
                      Public
                    </span>
                  )}
                </div>

                {editingContestMeta ? (
                  <form
                    onSubmit={handleSaveContestMeta}
                    className="space-y-2.5 pt-1 max-w-2xl"
                  >
                    <input
                      required
                      value={editContestTitle}
                      onChange={(e) => setEditContestTitle(e.target.value)}
                      placeholder="Contest title"
                      className="w-full rounded-[4px] border border-[#CA8A04] bg-[#110A07] px-3 py-1.5 font-cinzel text-lg font-bold text-[#F5E6D3] focus:outline-none"
                    />
                    <textarea
                      rows={2}
                      value={editContestDesc}
                      onChange={(e) => setEditContestDesc(e.target.value)}
                      placeholder="Contest description"
                      className="w-full rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 py-1.5 font-spectral text-xs text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={savingContestMeta || !editContestTitle.trim()}
                        className="rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-3.5 py-1.5 font-cinzel text-xs font-bold uppercase text-[#110A07] hover:bg-[#B8780A] cursor-pointer"
                      >
                        {savingContestMeta ? "Saving..." : "Save Name & Details"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingContestMeta(false)}
                        className="rounded-[4px] border border-[#462E22] bg-[#2A1810] px-3 py-1.5 font-cinzel text-xs text-[#BFA98A] hover:text-[#F5E6D3] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h1 className="font-cinzel text-2xl font-bold text-[#F5E6D3]">
                        {activeContest.title}
                      </h1>
                      <button
                        type="button"
                        onClick={() => {
                          setEditContestTitle(activeContest.title);
                          setEditContestDesc(activeContest.description);
                          setEditingContestMeta(true);
                        }}
                        className="inline-flex items-center gap-1 rounded-[4px] border border-[#462E22] bg-[#110A07] px-2.5 py-1 font-cinzel text-[10px] font-semibold uppercase tracking-[0.5px] text-[#BFA98A] hover:border-[#CA8A04] hover:text-[#CA8A04] cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" />
                        Edit Name
                      </button>
                    </div>
                    <p className="font-spectral text-xs sm:text-sm text-[#BFA98A] max-w-3xl">
                      {activeContest.description}
                    </p>
                  </>
                )}
              </div>

              {/* Invite Link, Join Code, Visibility & Controls */}
              <div className="flex flex-wrap items-center gap-2">
                {activeContest.inviteToken && (
                  <div className="flex items-center gap-1.5 rounded-[4px] border border-[#462E22] bg-[#2A1810] px-3 py-1.5 text-xs">
                    <Link2 className="h-3.5 w-3.5 text-[#CA8A04]" />
                    <button
                      type="button"
                      onClick={() =>
                        copyValue(
                          "invite",
                          inviteUrl || `/invite/${activeContest.inviteToken}`
                        )
                      }
                      className="font-cinzel text-[11px] font-semibold uppercase tracking-[0.6px] text-[#F5E6D3] hover:text-[#CA8A04] cursor-pointer"
                    >
                      {copiedKey === "invite" ? "Copied Invite URL!" : "Copy Invite Link"}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        patchActiveContest({ action: "regenerate_invite_token" })
                      }
                      title="Regenerate invite link"
                      className="text-[#BFA98A] hover:text-[#F5E6D3] ml-1 cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" />
                    </button>
                  </div>
                )}

                {activeContest.joinCode && (
                  <div className="flex items-center gap-2 rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 py-1.5 text-xs">
                    <span className="font-cinzel text-[10px] uppercase text-[#BFA98A]">
                      Code:
                    </span>
                    <code className="font-fira font-bold text-[#CA8A04]">
                      {activeContest.joinCode}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyValue("code", activeContest.joinCode)}
                      className="text-[#BFA98A] hover:text-[#CA8A04] cursor-pointer"
                    >
                      {copiedKey === "code" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#22C55E]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        patchActiveContest({ action: "regenerate_join_code" })
                      }
                      className="text-[#BFA98A] hover:text-[#F5E6D3] cursor-pointer"
                      title="Regenerate joining code"
                    >
                      <RefreshCw className="h-3 w-3" />
                    </button>
                  </div>
                )}

                {isAdmin && (
                  <button
                    type="button"
                    onClick={() =>
                      patchActiveContest({
                        visibility:
                          activeContest.visibility === "private"
                            ? "public"
                            : "private",
                      })
                    }
                    className="rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 py-1.5 font-cinzel text-[11px] font-semibold uppercase text-[#F5E6D3] hover:border-[#CA8A04] cursor-pointer"
                  >
                    {activeContest.visibility === "private"
                      ? "Make Public"
                      : "Make Private"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    patchActiveContest({ strictMode: !activeContest.strictMode })
                  }
                  className={`inline-flex items-center gap-1.5 rounded-[4px] border px-3 py-1.5 font-cinzel text-xs font-semibold uppercase tracking-[0.5px] cursor-pointer ${
                    activeContest.strictMode
                      ? "border-[#CA8A04] bg-[#CA8A04]/20 text-[#F5E6D3]"
                      : "border-[#462E22] bg-[#110A07] text-[#BFA98A] hover:border-[#CA8A04]/60 hover:text-[#F5E6D3]"
                  }`}
                >
                  <ShieldAlert className="h-3.5 w-3.5 text-[#CA8A04]" />
                  Strict Mode: {activeContest.strictMode ? "ON" : "OFF"}
                </button>

                {managedContests.length <= 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setNewContestVisibility(isAdmin ? "public" : "private");
                      setShowNewContest(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-[4px] border border-[#CA8A04]/60 bg-[#2A1810] px-3 py-1.5 font-cinzel text-xs font-semibold uppercase text-[#CA8A04] hover:border-[#DAA520] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    New Contest
                  </button>
                )}

                {confirmDeleteContest ? (
                  <div className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#B91C1C] bg-[#991B1B]/25 px-2.5 py-1">
                    <span className="font-cinzel text-[10px] font-bold uppercase text-[#FCA5A5]">
                      Delete?
                    </span>
                    <button
                      type="button"
                      disabled={deletingContest}
                      onClick={handleDeleteContest}
                      className="rounded-[2px] bg-[#B91C1C] px-2 py-0.5 font-cinzel text-[10px] font-bold uppercase text-[#F5E6D3] hover:bg-[#DC2626] cursor-pointer"
                    >
                      {deletingContest ? "..." : "Yes"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteContest(false)}
                      className="rounded-[2px] border border-[#462E22] bg-[#110A07] px-2 py-0.5 font-cinzel text-[10px] text-[#BFA98A] hover:text-[#F5E6D3] cursor-pointer"
                    >
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteContest(true)}
                    className="inline-flex items-center gap-1 rounded-[4px] border border-[#B91C1C]/70 bg-[#991B1B]/20 px-3 py-1.5 font-cinzel text-xs font-semibold uppercase text-[#FCA5A5] hover:bg-[#991B1B]/35 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Contest
                  </button>
                )}
              </div>
            </div>

            {/* Studio Sub-Navigation */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#462E22] pt-4">
              <div className="inline-flex rounded-[4px] border border-[#462E22] bg-[#110A07] p-1 gap-1">
                {(
                  [
                    {
                      id: "rounds",
                      label: `Rounds & Questions (${activeContest.rounds.length})`,
                    },
                    { id: "submissions", label: "Code Submissions" },
                    { id: "leaderboard", label: "Leaderboard & Scores" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`rounded-[2px] px-3.5 py-1.5 font-cinzel text-xs font-semibold uppercase tracking-[0.5px] transition-colors duration-300 cursor-pointer ${
                      tab === item.id
                        ? "bg-[#CA8A04] text-[#110A07] font-bold"
                        : "text-[#BFA98A] hover:text-[#F5E6D3]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {tab === "rounds" && (
                <button
                  type="button"
                  onClick={() => {
                    const now = Date.now();
                    setNewRoundStartLocal(
                      toLocalInputValue(new Date(now).toISOString())
                    );
                    setNewRoundEndLocal(
                      toLocalInputValue(
                        new Date(now + 24 * 3600 * 1000).toISOString()
                      )
                    );
                    setShowNewRound(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-4 py-1.5 font-cinzel text-xs font-bold uppercase tracking-[0.5px] text-[#110A07] hover:bg-[#B8780A] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Round (MCQ / Coding)
                </button>
              )}
            </div>
          </div>

          {tab === "rounds" ? (
            activeContest.rounds.length === 0 ? (
              <div className="rounded-[4px] border border-dashed border-[#462E22] bg-[#1D110B] p-12 text-center space-y-3">
                <p className="font-cinzel text-base font-bold text-[#F5E6D3]">
                  No rounds in this contest yet.
                </p>
                <p className="font-spectral text-xs text-[#BFA98A]">
                  Click &ldquo;Add Round (MCQ / Coding)&rdquo; above to schedule your first
                  round and add custom or Global Library questions.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {activeContest.rounds
                  .slice()
                  .sort((a, b) => a.order - b.order)
                  .map((round) => (
                    <RoundEditorCard
                      key={round.id}
                      contestId={activeContest.id}
                      round={round}
                      questionBank={questions}
                      serverNowMs={serverNowMs}
                      currentUserId={currentUser?.id}
                      isAdmin={Boolean(isAdmin)}
                      onUpdated={() => {
                        loadAll();
                        setRefreshTick((t) => t + 1);
                      }}
                      onOpenNewMcq={(rId, secId, secTitle) =>
                        setMcqModalTarget({
                          contestId: activeContest.id,
                          roundId: rId,
                          sectionId: secId,
                          sectionTitle: secTitle,
                        })
                      }
                      onEditMcq={(rId, question, secId, secTitle) =>
                        setMcqModalTarget({
                          contestId: activeContest.id,
                          roundId: rId,
                          sectionId: secId,
                          sectionTitle: secTitle,
                          editingQuestion: question,
                        })
                      }
                      onOpenNewCoding={(rId) =>
                        setCodingModalTarget({
                          contestId: activeContest.id,
                          roundId: rId,
                        })
                      }
                      onEditCoding={(rId, question) =>
                        setCodingModalTarget({
                          contestId: activeContest.id,
                          roundId: rId,
                          editingQuestion: question,
                        })
                      }
                      onOpenAccess={(q) => setAccessModalQuestion(q)}
                    />
                  ))}
              </div>
            )
          ) : tab === "submissions" ? (
            <ModeratorSubmissionsFeed
              contest={activeContest}
              questions={questions}
            />
          ) : (
            <LeaderboardPanel
              contestId={activeContest.id}
              isModerator={true}
              questions={questions}
              refreshSignal={refreshTick}
            />
          )}
        </>
      ) : (
        <div className="rounded-[4px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-12 text-center space-y-4">
          <h2 className="font-cinzel text-xl font-bold text-[#F5E6D3]">
            Host Your First Private Contest
          </h2>
          <p className="font-spectral text-sm text-[#BFA98A] max-w-md mx-auto">
            Create a private contest with an instant shareable invite link, add MCQ &amp;
            Coding rounds, and include trials from the Global Library or your own bank.
          </p>
          <button
            type="button"
            onClick={() => {
              setNewContestVisibility(isAdmin ? "public" : "private");
              setShowNewContest(true);
            }}
            className="inline-flex items-center gap-2 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-5 py-2.5 font-cinzel text-xs font-bold uppercase tracking-[0.5px] text-[#110A07] hover:bg-[#B8780A] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Create Contest
          </button>
        </div>
      )}

      {/* New Contest Modal */}
      {showNewContest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#110A07]/85 p-4 backdrop-blur-md">
          <div className="w-full max-w-lg rounded-[6px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-6 shadow-[0_8px_32px_rgba(202,138,4,0.3)] space-y-4">
            <h3 className="font-cinzel text-base font-bold text-[#F5E6D3]">
              {isAdmin ? "Create New Contest" : "Host a Private Contest"}
            </h3>
            <form onSubmit={handleCreateContest} className="space-y-3.5">
              <div>
                <label className="block font-cinzel text-[11px] font-semibold uppercase tracking-[0.5px] text-[#BFA98A] mb-1">
                  Contest Title
                </label>
                <input
                  required
                  value={newContestTitle}
                  onChange={(e) => setNewContestTitle(e.target.value)}
                  placeholder="e.g., Winter CodeFest 2026"
                  className="w-full h-10 rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 font-spectral text-sm text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-cinzel text-[11px] font-semibold uppercase tracking-[0.5px] text-[#BFA98A] mb-1">
                    Custom Join Code (optional)
                  </label>
                  <input
                    value={newContestJoinCode}
                    onChange={(e) =>
                      setNewContestJoinCode(e.target.value.toUpperCase())
                    }
                    placeholder="Auto-generated"
                    className="w-full h-10 rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 font-fira text-xs uppercase text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-cinzel text-[11px] font-semibold uppercase tracking-[0.5px] text-[#BFA98A] mb-1">
                    Visibility
                  </label>
                  {isAdmin ? (
                    <select
                      value={newContestVisibility}
                      onChange={(e) =>
                        setNewContestVisibility(e.target.value as ContestVisibility)
                      }
                      className="w-full h-10 rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 font-spectral text-xs text-[#F5E6D3]"
                    >
                      <option value="public">Public (Directory)</option>
                      <option value="private">Private (Invite Link Only)</option>
                    </select>
                  ) : (
                    <div className="flex h-10 items-center gap-2 rounded-[4px] border border-[#462E22] bg-[#2A1810] px-3 font-cinzel text-[11px] font-semibold uppercase text-[#F5E6D3]">
                      <Lock className="h-3.5 w-3.5 text-[#CA8A04]" />
                      Private (Invite Link)
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="block font-cinzel text-[11px] font-semibold uppercase tracking-[0.5px] text-[#BFA98A] mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={newContestDesc}
                  onChange={(e) => setNewContestDesc(e.target.value)}
                  placeholder="Describe rounds and rules..."
                  className="w-full rounded-[4px] border border-[#462E22] bg-[#110A07] p-3 font-spectral text-sm text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2 rounded-[4px] border border-[#462E22] bg-[#110A07] p-3 text-xs text-[#F5E6D3] cursor-pointer hover:border-[#CA8A04]/60">
                <input
                  type="checkbox"
                  checked={newContestStrict}
                  onChange={(e) => setNewContestStrict(e.target.checked)}
                  className="accent-[#CA8A04]"
                />
                <span>
                  <strong className="font-cinzel text-[#CA8A04]">
                    Enable Strict Proctoring Mode
                  </strong>{" "}
                  (Fullscreen required during active rounds)
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewContest(false)}
                  className="rounded-[4px] border border-[#462E22] bg-[#2A1810] px-4 py-2 font-cinzel text-xs text-[#BFA98A] hover:border-[#CA8A04] hover:text-[#F5E6D3] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-4 py-2 font-cinzel text-xs font-bold uppercase text-[#110A07] hover:bg-[#B8780A] cursor-pointer"
                >
                  Create Contest
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New Round Modal */}
      {showNewRound && activeContest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#110A07]/85 p-4 backdrop-blur-md">
          <div className="w-full max-w-lg rounded-[6px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-6 shadow-[0_8px_32px_rgba(202,138,4,0.3)] space-y-4">
            <h3 className="font-cinzel text-base font-bold text-[#F5E6D3]">
              Add Round to {activeContest.title}
            </h3>
            <form onSubmit={handleCreateRound} className="space-y-3">
              <div>
                <label className="block font-cinzel text-[11px] font-semibold uppercase tracking-[0.5px] text-[#BFA98A] mb-1">
                  Round Type
                </label>
                <select
                  value={newRoundType}
                  onChange={(e) =>
                    setNewRoundType(e.target.value as "mcq" | "coding")
                  }
                  className="w-full rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 py-2 font-spectral text-sm text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
                >
                  <option value="mcq">MCQ Round (Sectioned Objective Questions)</option>
                  <option value="coding">
                    Coding Round (C / C++ / Java / Python)
                  </option>
                </select>
              </div>
              <div>
                <label className="block font-cinzel text-[11px] font-semibold uppercase tracking-[0.5px] text-[#BFA98A] mb-1">
                  Round Title
                </label>
                <input
                  required
                  value={newRoundTitle}
                  onChange={(e) => setNewRoundTitle(e.target.value)}
                  placeholder="e.g., Round 1: Screening Trial"
                  className="w-full rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 py-2 font-spectral text-sm text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-cinzel text-[11px] font-semibold uppercase tracking-[0.5px] text-[#BFA98A] mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={newRoundDesc}
                  onChange={(e) => setNewRoundDesc(e.target.value)}
                  className="w-full rounded-[4px] border border-[#462E22] bg-[#110A07] p-3 font-spectral text-sm text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block font-cinzel text-[10px] font-semibold uppercase text-[#BFA98A] mb-1">
                    Start Time
                  </label>
                  <input
                    type="datetime-local"
                    value={newRoundStartLocal}
                    onChange={(e) => setNewRoundStartLocal(e.target.value)}
                    className="w-full rounded-[4px] border border-[#462E22] bg-[#110A07] px-2.5 py-2 font-fira text-xs text-[#F5E6D3]"
                  />
                </div>
                <div>
                  <label className="block font-cinzel text-[10px] font-semibold uppercase text-[#BFA98A] mb-1">
                    End Time
                  </label>
                  <input
                    type="datetime-local"
                    value={newRoundEndLocal}
                    onChange={(e) => setNewRoundEndLocal(e.target.value)}
                    className="w-full rounded-[4px] border border-[#462E22] bg-[#110A07] px-2.5 py-2 font-fira text-xs text-[#F5E6D3]"
                  />
                </div>
                <div>
                  <label className="block font-cinzel text-[10px] font-semibold uppercase text-[#BFA98A] mb-1">
                    Duration (mins)
                  </label>
                  <input
                    type="number"
                    min={5}
                    value={newRoundDuration}
                    onChange={(e) =>
                      setNewRoundDuration(Number(e.target.value) || 60)
                    }
                    className="w-full rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 py-2 font-fira text-sm text-[#F5E6D3]"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewRound(false)}
                  className="rounded-[4px] border border-[#462E22] bg-[#2A1810] px-4 py-2 font-cinzel text-xs text-[#BFA98A] hover:border-[#CA8A04] hover:text-[#F5E6D3] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-4 py-2 font-cinzel text-xs font-bold uppercase text-[#110A07] hover:bg-[#B8780A] cursor-pointer"
                >
                  Add Round
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {mcqModalTarget && (
        <McqQuestionModal
          contestId={mcqModalTarget.contestId}
          roundId={mcqModalTarget.roundId}
          sections={
            mcqModalTarget.roundId
              ? activeContest?.rounds.find((r) => r.id === mcqModalTarget.roundId)
                  ?.sections ?? []
              : []
          }
          defaultSectionId={mcqModalTarget.sectionId}
          defaultSectionTitle={mcqModalTarget.sectionTitle}
          editingQuestion={mcqModalTarget.editingQuestion}
          onClose={() => setMcqModalTarget(null)}
          onSaved={() => {
            loadAll();
            setRefreshTick((t) => t + 1);
          }}
        />
      )}

      {codingModalTarget && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-[#110A07]/85 p-4 sm:p-6 backdrop-blur-md">
          <div className="mx-auto my-4 max-w-5xl">
            <DslQuestionStudio
              key={codingModalTarget.editingQuestion?.id ?? `new-${codingModalTarget.roundId}`}
              defaultContestId={codingModalTarget.contestId}
              defaultRoundId={codingModalTarget.roundId}
              initialQuestion={codingModalTarget.editingQuestion}
              onClose={() => setCodingModalTarget(null)}
              onCreated={() => {
                loadAll();
                setRefreshTick((t) => t + 1);
              }}
            />
          </div>
        </div>
      )}

      {accessModalQuestion && (
        <QuestionAccessModal
          question={accessModalQuestion}
          onClose={() => setAccessModalQuestion(null)}
          onUpdated={() => {
            loadAll();
          }}
        />
      )}
    </main>
  );
}

export default function ModeratorPage() {
  return (
    <Suspense
      fallback={
        <div className="p-10 text-center font-spectral text-sm text-[#BFA98A]">
          Loading Studio...
        </div>
      }
    >
      <ModeratorContent />
    </Suspense>
  );
}
