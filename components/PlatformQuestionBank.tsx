"use client";

import {
  BookOpen,
  Code2,
  Globe,
  Layers,
  Lock,
  Pencil,
  Plus,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import React, { useState } from "react";
import { DslQuestionStudio } from "@/components/DslQuestionStudio";
import { LatexText } from "@/components/LatexText";
import { McqQuestionModal } from "@/components/McqQuestionModal";
import { QuestionAccessModal } from "@/components/QuestionAccessModal";
import { useUser } from "@/components/UserContext";
import {
  canEditQuestion,
  getQuestionSummary,
  isGlobalQuestion,
  type CodingQuestion,
  type MCQQuestion,
  type Question,
} from "@/lib/types";

interface PlatformQuestionBankProps {
  questions: Question[];
  activeContestId?: string;
  defaultRoundId?: string;
  onUpdated: () => void;
}

export function PlatformQuestionBank({
  questions,
  activeContestId,
  defaultRoundId,
  onUpdated,
}: PlatformQuestionBankProps) {
  const { currentUser } = useUser();
  const isAdmin = currentUser?.role === "moderator";

  const [scopeTab, setScopeTab] = useState<"global" | "mine" | "shared">(
    isAdmin ? "global" : "mine"
  );
  const [kindFilter, setKindFilter] = useState<"all" | "coding" | "mcq">("all");
  const [difficultyFilter, setDifficultyFilter] = useState<
    "all" | "Easy" | "Medium" | "Hard"
  >("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [showDslStudio, setShowDslStudio] = useState(Boolean(defaultRoundId));
  const [editingCoding, setEditingCoding] = useState<CodingQuestion | null>(null);
  const [mcqModalOpen, setMcqModalOpen] = useState(false);
  const [editingMcq, setEditingMcq] = useState<MCQQuestion | null>(null);
  const [accessTarget, setAccessTarget] = useState<Question | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const globalList = questions.filter((q) => isGlobalQuestion(q));
  const myList = currentUser
    ? questions.filter((q) => q.ownerId === currentUser.id)
    : [];
  const sharedList = currentUser
    ? questions.filter((q) => {
        if (q.ownerId === currentUser.id || isGlobalQuestion(q)) return false;
        if (isAdmin && q.allowModeratorAccess) return true;
        return (q.sharedWith ?? []).some((u) => u.userId === currentUser.id);
      })
    : [];

  const activeScopeQuestions =
    scopeTab === "mine" ? myList : scopeTab === "shared" ? sharedList : globalList;

  const filteredQuestions = activeScopeQuestions.filter((q) => {
    if (kindFilter !== "all" && q.kind !== kindFilter) return false;
    if (difficultyFilter !== "all" && q.difficulty !== difficultyFilter) {
      return false;
    }
    if (searchQuery.trim()) {
      const term = searchQuery.trim().toLowerCase();
      const hay =
        q.kind === "coding"
          ? `${q.title} ${q.description} ${q.tags.join(" ")}`.toLowerCase()
          : `${q.prompt} ${q.sectionName ?? ""} ${q.tags.join(" ")}`.toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });

  const handleDeleteQuestion = async (id: string) => {
    setDeletingId(id);
    try {
      const res = await fetch(`/api/questions?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setConfirmDeleteId(null);
        if (editingCoding?.id === id) setEditingCoding(null);
        onUpdated();
      }
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6 font-spectral text-[#F5E6D3]">
      <div className="rounded-[4px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-6 shadow-[0_4px_16px_rgba(202,138,4,0.2)] space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-cinzel text-xl font-bold text-[#F5E6D3] flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-[#CA8A04]" />
              Question Library &amp; Collaborations
            </h2>
            <p className="font-spectral text-xs sm:text-sm text-[#BFA98A] max-w-2xl">
              {isAdmin
                ? "Curate the Global Question Library for all guild members, create new trials, and review user-shared problems."
                : "Author private Coding & MCQ trials for your contests, share access with peers or the website admin, and browse the Global Library."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setEditingMcq(null);
                setMcqModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#CA8A04] bg-[#2A1810] px-3.5 py-2 font-cinzel text-xs font-semibold uppercase tracking-[0.6px] text-[#CA8A04] hover:border-[#DAA520] hover:bg-[#462E22]/50 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              New MCQ
            </button>

            <button
              type="button"
              onClick={() => {
                if (showDslStudio && !editingCoding) {
                  setShowDslStudio(false);
                } else {
                  setEditingCoding(null);
                  setShowDslStudio(true);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-4 py-2 font-cinzel text-xs font-bold uppercase tracking-[0.6px] text-[#110A07] hover:bg-[#B8780A] cursor-pointer"
            >
              <Code2 className="h-3.5 w-3.5" />
              {showDslStudio && !editingCoding
                ? "Hide Coding Studio"
                : "+ New Coding Problem"}
            </button>
          </div>
        </div>

        {/* Scope Tabs + Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#462E22] pt-4">
          <div className="inline-flex rounded-[4px] border border-[#462E22] bg-[#160C08] p-1 gap-1">
            <button
              type="button"
              onClick={() => setScopeTab("global")}
              className={`inline-flex items-center gap-1.5 rounded-[2px] px-3 py-1.5 font-cinzel text-[11px] font-semibold uppercase tracking-[0.6px] cursor-pointer ${
                scopeTab === "global"
                  ? "bg-[#CA8A04] text-[#110A07] font-bold"
                  : "text-[#BFA98A] hover:text-[#F5E6D3]"
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              Global Library ({globalList.length})
            </button>

            <button
              type="button"
              onClick={() => setScopeTab("mine")}
              className={`inline-flex items-center gap-1.5 rounded-[2px] px-3 py-1.5 font-cinzel text-[11px] font-semibold uppercase tracking-[0.6px] cursor-pointer ${
                scopeTab === "mine"
                  ? "bg-[#CA8A04] text-[#110A07] font-bold"
                  : "text-[#BFA98A] hover:text-[#F5E6D3]"
              }`}
            >
              <Lock className="h-3.5 w-3.5" />
              My Questions ({myList.length})
            </button>

            <button
              type="button"
              onClick={() => setScopeTab("shared")}
              className={`inline-flex items-center gap-1.5 rounded-[2px] px-3 py-1.5 font-cinzel text-[11px] font-semibold uppercase tracking-[0.6px] cursor-pointer ${
                scopeTab === "shared"
                  ? "bg-[#CA8A04] text-[#110A07] font-bold"
                  : "text-[#BFA98A] hover:text-[#F5E6D3]"
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              {isAdmin ? "Shared With Admin" : "Shared With Me"} (
              {sharedList.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={kindFilter}
              onChange={(e) =>
                setKindFilter(e.target.value as "all" | "coding" | "mcq")
              }
              className="h-8 rounded-[4px] border border-[#462E22] bg-[#110A07] px-2.5 font-spectral text-xs text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
            >
              <option value="all">All Types</option>
              <option value="coding">Coding Only</option>
              <option value="mcq">MCQ Only</option>
            </select>

            <select
              value={difficultyFilter}
              onChange={(e) =>
                setDifficultyFilter(
                  e.target.value as "all" | "Easy" | "Medium" | "Hard"
                )
              }
              className="h-8 rounded-[4px] border border-[#462E22] bg-[#110A07] px-2.5 font-spectral text-xs text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
            >
              <option value="all">All Difficulties</option>
              <option value="Easy">Easy</option>
              <option value="Medium">Medium</option>
              <option value="Hard">Hard</option>
            </select>

            <div className="relative w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#CA8A04]" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search questions..."
                className="h-8 w-full rounded-[4px] border border-[#462E22] bg-[#110A07] pl-8 pr-3 font-spectral text-xs text-[#F5E6D3] placeholder:text-[#BFA98A]/50 focus:border-[#CA8A04] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Question List */}
        {filteredQuestions.length === 0 ? (
          <div className="rounded-[4px] border border-dashed border-[#462E22] bg-[#110A07] p-8 text-center">
            <p className="font-spectral text-xs sm:text-sm text-[#BFA98A]">
              {scopeTab === "mine"
                ? "You haven't created any questions yet. Click '+ New Coding Problem' or '+ New MCQ' above."
                : scopeTab === "shared"
                ? "No questions have been shared with you yet."
                : "No Global Library questions match your filter."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#462E22] rounded-[4px] border border-[#462E22] bg-[#110A07]">
            {filteredQuestions.map((q) => {
              const editable = canEditQuestion(currentUser, q);
              const canShare =
                Boolean(currentUser && q.ownerId === currentUser.id) || isAdmin;
              const globalBadge = isGlobalQuestion(q);
              const sharedCount = (q.sharedWith ?? []).length;

              return (
                <div
                  key={q.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 hover:bg-[#1D110B]/70 transition-colors duration-200"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-[2px] border px-2 py-0.5 font-cinzel text-[10px] font-bold uppercase tracking-[0.8px] ${
                          q.kind === "coding"
                            ? "border-[#CA8A04]/50 bg-[#CA8A04]/15 text-[#CA8A04]"
                            : "border-[#462E22] bg-[#2A1810] text-[#F5E6D3]"
                        }`}
                      >
                        {q.kind === "coding" ? "Coding" : "MCQ"}
                      </span>

                      <span className="font-cinzel text-sm font-bold text-[#F5E6D3] line-clamp-1">
                        {q.kind === "coding" ? (
                          q.title
                        ) : (
                          <LatexText text={getQuestionSummary(q, 90)} />
                        )}
                      </span>

                      <span className="rounded-[2px] border border-[#462E22] bg-[#1D110B] px-2 py-0.5 font-cinzel text-[10px] font-semibold uppercase text-[#BFA98A]">
                        {q.difficulty}
                      </span>

                      <span className="font-fira text-xs font-semibold text-[#22C55E]">
                        {q.points} pts
                      </span>

                      {globalBadge ? (
                        <span className="inline-flex items-center gap-1 rounded-[2px] bg-[#22C55E]/20 px-2 py-0.5 font-cinzel text-[10px] font-semibold uppercase text-[#22C55E]">
                          <Globe className="h-2.5 w-2.5" />
                          Global
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#462E22] bg-[#160C08] px-2 py-0.5 font-cinzel text-[10px] uppercase text-[#BFA98A]">
                          <Lock className="h-2.5 w-2.5" />
                          Private
                        </span>
                      )}

                      {!globalBadge && q.allowModeratorAccess && (
                        <span className="inline-flex items-center gap-1 rounded-[2px] bg-[#CA8A04]/20 px-2 py-0.5 font-cinzel text-[10px] uppercase text-[#CA8A04]">
                          <ShieldCheck className="h-2.5 w-2.5" />
                          Admin Access
                        </span>
                      )}

                      {sharedCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#462E22] bg-[#2A1810] px-2 py-0.5 font-cinzel text-[10px] uppercase text-[#BFA98A]">
                          <Users className="h-2.5 w-2.5" />
                          Shared ({sharedCount})
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 font-spectral text-xs text-[#BFA98A]">
                      {q.kind === "coding" ? (
                        <span className="line-clamp-1 max-w-2xl">
                          {q.description}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#BFA98A]">
                          <Layers className="h-3 w-3 text-[#CA8A04]" />
                          {q.sectionName || "General MCQ"}
                        </span>
                      )}
                      {q.ownerName && (
                        <span className="text-[11px] text-[#BFA98A]/75">
                          • by {q.ownerName}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {canShare && (
                      <button
                        type="button"
                        onClick={() => setAccessTarget(q)}
                        className="inline-flex items-center gap-1 rounded-[4px] border border-[#462E22] bg-[#1D110B] px-2.5 py-1 font-cinzel text-[11px] font-semibold uppercase text-[#F5E6D3] hover:border-[#CA8A04] cursor-pointer"
                      >
                        <Share2 className="h-3 w-3 text-[#CA8A04]" />
                        Access
                      </button>
                    )}

                    {editable && (
                      <button
                        type="button"
                        onClick={() => {
                          if (q.kind === "coding") {
                            setEditingCoding(q);
                            setShowDslStudio(true);
                          } else {
                            setEditingMcq(q);
                            setMcqModalOpen(true);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-[4px] border border-[#CA8A04]/60 bg-[#2A1810] px-2.5 py-1 font-cinzel text-[11px] font-semibold uppercase text-[#CA8A04] hover:border-[#DAA520] cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" />
                        Edit
                      </button>
                    )}

                    {editable &&
                      (confirmDeleteId === q.id ? (
                        <div className="inline-flex items-center gap-1 rounded-[4px] border border-[#B91C1C] bg-[#991B1B]/25 px-2 py-0.5">
                          <button
                            type="button"
                            disabled={deletingId === q.id}
                            onClick={() => handleDeleteQuestion(q.id)}
                            className="rounded-[2px] bg-[#B91C1C] px-2 py-0.5 font-cinzel text-[10px] font-bold uppercase text-[#F5E6D3] hover:bg-[#DC2626] cursor-pointer"
                          >
                            {deletingId === q.id ? "..." : "Confirm"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-1.5 py-0.5 font-cinzel text-[10px] text-[#BFA98A] hover:text-[#F5E6D3] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(q.id)}
                          className="inline-flex items-center gap-1 rounded-[4px] border border-[#B91C1C]/70 bg-[#991B1B]/20 px-2.5 py-1 font-cinzel text-[11px] font-semibold uppercase text-[#FCA5A5] hover:bg-[#991B1B]/35 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                          Remove
                        </button>
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showDslStudio && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-[#110A07]/85 p-4 sm:p-6 backdrop-blur-md">
          <div className="mx-auto my-4 max-w-5xl">
            <DslQuestionStudio
              key={editingCoding?.id ?? "new"}
              defaultContestId={activeContestId}
              defaultRoundId={defaultRoundId}
              initialQuestion={editingCoding ?? undefined}
              onStartNew={() => setEditingCoding(null)}
              onClose={() => {
                setShowDslStudio(false);
                setEditingCoding(null);
              }}
              onCreated={() => {
                onUpdated();
              }}
            />
          </div>
        </div>
      )}

      {mcqModalOpen && (
        <McqQuestionModal
          editingQuestion={editingMcq ?? undefined}
          onClose={() => {
            setMcqModalOpen(false);
            setEditingMcq(null);
          }}
          onSaved={() => {
            onUpdated();
          }}
        />
      )}

      {accessTarget && (
        <QuestionAccessModal
          question={accessTarget}
          onClose={() => setAccessTarget(null)}
          onUpdated={() => {
            onUpdated();
          }}
        />
      )}
    </div>
  );
}
