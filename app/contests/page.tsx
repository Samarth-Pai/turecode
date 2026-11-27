"use client";

import {
  ArrowRight,
  CheckCircle2,
  Copy,
  Globe,
  KeyRound,
  Layers,
  Link2,
  Lock,
  Plus,
  Search,
  Settings,
  ShieldAlert,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import React, { Suspense, useEffect, useState } from "react";
import { useUser } from "@/components/UserContext";
import { recordServerTime, useSyncedNow } from "@/lib/server-clock";
import {
  canManageContest,
  getRoundStatus,
  type Contest,
  type ContestVisibility,
} from "@/lib/types";

interface ContestsPayload {
  contests: Contest[];
  serverNow?: number;
}

function ContestsHubContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { currentUser, enrolledContestIds, joinContestByCode } = useUser();

  const initialFilterParam = searchParams.get("filter");
  const openCreateFromUrl = searchParams.get("create") === "1";

  const [data, setData] = useState<ContestsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const nowMs = useSyncedNow(clockOffsetMs);

  const [scopeTab, setScopeTab] = useState<"public" | "mine" | "enrolled">(
    initialFilterParam === "mine"
      ? "mine"
      : initialFilterParam === "enrolled"
      ? "enrolled"
      : "public"
  );
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "upcoming">("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinFeedback, setJoinFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [manualShowCreate, setManualShowCreate] = useState(false);
  const showCreateModal = manualShowCreate || openCreateFromUrl;
  const setShowCreateModal = (open: boolean) => {
    setManualShowCreate(open);
    if (!open && openCreateFromUrl) {
      router.replace("/contests");
    }
  };

  const isAdmin = currentUser?.role === "moderator";
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newJoinCode, setNewJoinCode] = useState("");
  const [newVisibility, setNewVisibility] = useState<ContestVisibility>("private");
  const [newStrict, setNewStrict] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/contests", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (active && json) {
          if (typeof json.serverNow === "number") {
            setClockOffsetMs(recordServerTime(json.serverNow));
          }
          setData(json);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [currentUser?.id]);

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCodeInput.trim()) return;
    if (!currentUser) {
      router.push("/login?redirect=/contests");
      return;
    }
    setJoinFeedback(null);
    setJoinBusy(true);
    try {
      const res = await joinContestByCode(joinCodeInput.trim().toUpperCase());
      if (!res.ok) {
        setJoinFeedback({ type: "err", text: res.error || "Invalid joining code" });
        return;
      }
      setJoinCodeInput("");
      if (res.contestId) {
        router.push(`/contests/${res.contestId}`);
      }
    } finally {
      setJoinBusy(false);
    }
  };

  const handleCreateContest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) {
      router.push("/login?redirect=/contests?create=1");
      return;
    }
    if (!newTitle.trim()) return;
    setCreating(true);
    setCreateError(null);
    try {
      const res = await fetch("/api/contests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newTitle.trim(),
          description: newDesc.trim(),
          joinCode: newJoinCode.trim(),
          visibility: isAdmin ? newVisibility : "private",
          strictMode: newStrict,
          rounds: [],
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setCreateError(json.error || "Failed to create contest");
        return;
      }
      setManualShowCreate(false);
      setNewTitle("");
      setNewDesc("");
      setNewJoinCode("");
      setNewStrict(false);
      router.push(`/moderator?contestId=${json.contest.id}&tab=rounds`);
    } catch {
      setCreateError("Network error while creating contest");
    } finally {
      setCreating(false);
    }
  };

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const allContests = data?.contests ?? [];
  const publicContests = allContests.filter((c) => c.visibility !== "private");
  const myHostedContests = currentUser
    ? allContests.filter((c) => c.organizerId === currentUser.id || isAdmin)
    : [];
  const enrolledList = currentUser
    ? allContests.filter(
        (c) =>
          enrolledContestIds.includes(c.id) ||
          (c.enrolledUserIds ?? []).includes(currentUser.id)
      )
    : [];

  const baseList =
    scopeTab === "mine"
      ? myHostedContests
      : scopeTab === "enrolled"
      ? enrolledList
      : publicContests;

  const filteredContests = baseList.filter((c) => {
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      if (
        !c.title.toLowerCase().includes(q) &&
        !c.description.toLowerCase().includes(q) &&
        !c.organizerName.toLowerCase().includes(q)
      ) {
        return false;
      }
    }
    if (statusFilter === "all") return true;
    const statuses = c.rounds.map((r) => getRoundStatus(r, nowMs));
    if (statusFilter === "active") return statuses.includes("ACTIVE");
    if (statusFilter === "upcoming") return statuses.includes("UPCOMING");
    return true;
  });

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 space-y-6">
      {/* Header + Actions */}
      <div className="rounded-[4px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-6 shadow-[0_4px_16px_rgba(202,138,4,0.2)] flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-cinzel text-2xl sm:text-3xl font-bold text-[#F5E6D3]">
            Contests &amp; Private Arenas
          </h1>
          <p className="font-spectral text-sm text-[#BFA98A] mt-1">
            Enter public trials, unlock private invite links, or forge your own private
            contest with custom and Global Library questions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <form onSubmit={handleJoinSubmit} className="flex items-center gap-1.5">
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#CA8A04]" />
              <input
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                placeholder="Join code..."
                className="h-9 w-36 rounded-[4px] border border-[#462E22] bg-[#110A07] pl-8 pr-2.5 font-fira text-xs uppercase text-[#F5E6D3] placeholder:text-[#BFA98A]/50 focus:border-[#CA8A04] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={joinBusy || !joinCodeInput.trim()}
              className="h-9 rounded-[4px] border border-[#CA8A04] bg-[#2A1810] px-3 font-cinzel text-xs font-semibold uppercase text-[#CA8A04] hover:bg-[#462E22]/60 disabled:opacity-35 cursor-pointer"
            >
              {joinBusy ? "..." : "Join"}
            </button>
          </form>

          <button
            type="button"
            onClick={() => {
              if (!currentUser) {
                router.push("/login?redirect=/contests?create=1");
                return;
              }
              setNewVisibility(isAdmin ? "public" : "private");
              setCreateError(null);
              setShowCreateModal(true);
            }}
            className="h-9 inline-flex items-center gap-1.5 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-4 font-cinzel text-xs font-bold uppercase tracking-[0.8px] text-[#110A07] hover:bg-[#B8780A] transition-colors duration-300 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Host Contest
          </button>
        </div>
      </div>

      {joinFeedback && (
        <div
          className={`rounded-[4px] border px-4 py-2.5 font-spectral text-xs ${
            joinFeedback.type === "ok"
              ? "border-[#22C55E]/40 bg-[#22C55E]/15 text-[#22C55E]"
              : "border-[#B91C1C] bg-[#991B1B]/25 text-[#F87171]"
          }`}
        >
          {joinFeedback.text}
        </div>
      )}

      {/* Scope Tabs + Search & Status Filter */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#462E22] pb-3.5">
        <div className="inline-flex rounded-[4px] border border-[#462E22] bg-[#160C08] p-1 gap-1">
          <button
            type="button"
            onClick={() => setScopeTab("public")}
            className={`inline-flex items-center gap-1.5 rounded-[2px] px-3.5 py-1.5 font-cinzel text-[11px] font-semibold uppercase tracking-[0.8px] transition-all duration-300 cursor-pointer ${
              scopeTab === "public"
                ? "bg-[#CA8A04] text-[#110A07] font-bold"
                : "text-[#BFA98A] hover:text-[#F5E6D3]"
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            Public ({publicContests.length})
          </button>

          {currentUser && (
            <>
              <button
                type="button"
                onClick={() => setScopeTab("mine")}
                className={`inline-flex items-center gap-1.5 rounded-[2px] px-3.5 py-1.5 font-cinzel text-[11px] font-semibold uppercase tracking-[0.8px] transition-all duration-300 cursor-pointer ${
                  scopeTab === "mine"
                    ? "bg-[#CA8A04] text-[#110A07] font-bold"
                    : "text-[#BFA98A] hover:text-[#F5E6D3]"
                }`}
              >
                <Lock className="h-3.5 w-3.5" />
                {isAdmin ? "All Managed" : "My Hosted"} ({myHostedContests.length})
              </button>
              <button
                type="button"
                onClick={() => setScopeTab("enrolled")}
                className={`inline-flex items-center gap-1.5 rounded-[2px] px-3.5 py-1.5 font-cinzel text-[11px] font-semibold uppercase tracking-[0.8px] transition-all duration-300 cursor-pointer ${
                  scopeTab === "enrolled"
                    ? "bg-[#CA8A04] text-[#110A07] font-bold"
                    : "text-[#BFA98A] hover:text-[#F5E6D3]"
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Joined ({enrolledList.length})
              </button>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 rounded-[4px] border border-[#462E22] bg-[#160C08] p-1">
            {(
              [
                { id: "all", label: "All" },
                { id: "active", label: "Live" },
                { id: "upcoming", label: "Upcoming" },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`rounded-[2px] px-2.5 py-1 font-cinzel text-[10px] font-semibold uppercase tracking-[0.8px] cursor-pointer ${
                  statusFilter === f.id
                    ? "bg-[#CA8A04] text-[#110A07] font-bold"
                    : "text-[#BFA98A] hover:text-[#F5E6D3]"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="relative w-56">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#CA8A04]" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search contests..."
              className="h-8 w-full rounded-[4px] border border-[#462E22] bg-[#110A07] pl-8 pr-3 font-spectral text-xs text-[#F5E6D3] placeholder:text-[#BFA98A]/50 focus:border-[#CA8A04] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Contest Cards */}
      {loading && !data ? (
        <div className="rounded-[4px] border border-[#462E22] bg-[#1D110B] p-12 text-center font-spectral text-sm text-[#BFA98A]">
          Loading contests...
        </div>
      ) : filteredContests.length === 0 ? (
        <div className="rounded-[4px] border border-[#462E22] bg-[#1D110B] p-12 text-center space-y-3">
          <p className="font-cinzel text-base font-bold text-[#F5E6D3]">
            {scopeTab === "mine"
              ? "You haven't hosted any contests yet."
              : "No contests match your current filter."}
          </p>
          <p className="font-spectral text-xs text-[#BFA98A] max-w-md mx-auto">
            Click &ldquo;Host Contest&rdquo; to forge a private contest with an invite
            link and add questions from the Global Library or your own bank.
          </p>
          {scopeTab === "mine" && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-4 py-2 font-cinzel text-xs font-bold uppercase text-[#110A07] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Create Private Contest
            </button>
          )}
        </div>
      ) : (
        <div className="grid gap-4">
          {filteredContests.map((contest) => {
            const sortedRounds = contest.rounds
              .slice()
              .sort((a, b) => a.order - b.order);
            const statuses = sortedRounds.map((r) => getRoundStatus(r, nowMs));
            const isLive = statuses.includes("ACTIVE");
            const isUpcoming = !isLive && statuses.includes("UPCOMING");
            const canManage = canManageContest(currentUser, contest);
            const isEnrolled =
              canManage ||
              enrolledContestIds.includes(contest.id) ||
              (currentUser
                ? (contest.enrolledUserIds ?? []).includes(currentUser.id)
                : false);

            const inviteUrl =
              typeof window !== "undefined" && contest.inviteToken
                ? `${window.location.origin}/invite/${contest.inviteToken}`
                : "";

            return (
              <div
                key={contest.id}
                className="rounded-[4px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-5 sm:p-6 shadow-[0_2px_8px_rgba(202,138,4,0.2)] hover:border-[#CA8A04]/70 hover:shadow-[0_4px_16px_rgba(202,138,4,0.26)] transition-all duration-300 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-2 flex-1 min-w-[240px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-[2px] px-2.5 py-0.5 font-cinzel text-[10px] font-bold uppercase tracking-[1px] ${
                          isLive
                            ? "bg-[#22C55E]/20 text-[#22C55E]"
                            : isUpcoming
                            ? "bg-[#CA8A04]/20 text-[#CA8A04]"
                            : "bg-[#991B1B]/25 text-[#F87171]"
                        }`}
                      >
                        {isLive && (
                          <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                        )}
                        {isLive ? "Live Now" : isUpcoming ? "Upcoming" : "Ended"}
                      </span>

                      {contest.visibility === "private" ? (
                        <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#462E22] bg-[#2A1810] px-2.5 py-0.5 font-cinzel text-[10px] uppercase tracking-[1px] text-[#BFA98A]">
                          <Lock className="h-3 w-3" />
                          Private (Invite Only)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#462E22] bg-[#110A07] px-2.5 py-0.5 font-cinzel text-[10px] uppercase tracking-[1px] text-[#BFA98A]">
                          <Globe className="h-3 w-3 text-[#CA8A04]" />
                          Public
                        </span>
                      )}

                      {contest.strictMode && (
                        <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#B91C1C]/60 bg-[#991B1B]/20 px-2.5 py-0.5 font-cinzel text-[10px] uppercase tracking-[1px] text-[#FCA5A5]">
                          <ShieldAlert className="h-3 w-3" />
                          Strict Mode
                        </span>
                      )}

                      <span className="font-spectral text-xs text-[#BFA98A]">
                        by <strong className="text-[#F5E6D3]">{contest.organizerName}</strong>
                      </span>
                    </div>

                    <h2 className="font-cinzel text-xl font-bold text-[#F5E6D3]">
                      {contest.title}
                    </h2>
                    <p className="font-spectral text-sm text-[#BFA98A] max-w-3xl leading-[1.6]">
                      {contest.description}
                    </p>
                  </div>

                  {/* Right Actions */}
                  <div className="flex flex-col items-end gap-2 shrink-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {canManage && (
                        <Link
                          href={`/moderator?contestId=${contest.id}&tab=rounds`}
                          className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#CA8A04] bg-[#2A1810] px-3.5 py-2 font-cinzel text-xs font-bold uppercase tracking-[0.8px] text-[#CA8A04] hover:border-[#DAA520] hover:bg-[#462E22]/50 transition-all duration-300"
                        >
                          <Settings className="h-3.5 w-3.5" />
                          Manage Studio
                        </Link>
                      )}

                      <Link
                        href={`/contests/${contest.id}`}
                        className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-4 py-2 font-cinzel text-xs font-bold uppercase tracking-[0.8px] text-[#110A07] hover:bg-[#B8780A] transition-all duration-300"
                      >
                        {isEnrolled ? "Enter Contest" : "View & Join"}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>

                    {canManage && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {contest.inviteToken && (
                          <button
                            type="button"
                            onClick={() =>
                              copyText(
                                `inv-${contest.id}`,
                                inviteUrl || `/invite/${contest.inviteToken}`
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#462E22] bg-[#2A1810] px-2.5 py-1 font-cinzel text-[10px] font-semibold uppercase tracking-[0.6px] text-[#F5E6D3] hover:border-[#CA8A04] cursor-pointer"
                          >
                            {copiedKey === `inv-${contest.id}` ? (
                              <>
                                <CheckCircle2 className="h-3 w-3 text-[#22C55E]" />
                                Invite Link Copied!
                              </>
                            ) : (
                              <>
                                <Link2 className="h-3 w-3 text-[#CA8A04]" />
                                Copy Invite Link
                              </>
                            )}
                          </button>
                        )}
                        {contest.joinCode && (
                          <button
                            type="button"
                            onClick={() => copyText(`code-${contest.id}`, contest.joinCode)}
                            className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#462E22] bg-[#110A07] px-2.5 py-1 font-fira text-[11px] text-[#CA8A04] hover:border-[#CA8A04] cursor-pointer"
                          >
                            <span>Code: {contest.joinCode}</span>
                            {copiedKey === `code-${contest.id}` ? (
                              <CheckCircle2 className="h-3 w-3 text-[#22C55E]" />
                            ) : (
                              <Copy className="h-3 w-3 text-[#BFA98A]" />
                            )}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {sortedRounds.length > 0 && (
                  <div className="border-t border-[#462E22] pt-3.5 flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 font-cinzel text-[11px] font-semibold uppercase tracking-[0.8px] text-[#BFA98A] mr-1">
                      <Layers className="h-3.5 w-3.5 text-[#CA8A04]" />
                      Rounds:
                    </span>
                    {sortedRounds.map((r) => {
                      const rs = getRoundStatus(r, nowMs);
                      return (
                        <span
                          key={r.id}
                          className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#462E22] bg-[#110A07] px-2.5 py-1 font-spectral text-xs text-[#F5E6D3]"
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              rs === "ACTIVE"
                                ? "bg-[#22C55E]"
                                : rs === "UPCOMING"
                                ? "bg-[#CA8A04]"
                                : "bg-[#991B1B]"
                            }`}
                          />
                          <span>{r.title}</span>
                          <span className="font-fira text-[10px] uppercase text-[#BFA98A]">
                            ({r.type})
                          </span>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Host Contest Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#110A07]/85 p-4 backdrop-blur-md">
          <div className="w-full max-w-lg rounded-[6px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-6 shadow-[0_8px_32px_rgba(202,138,4,0.3)] space-y-4">
            <div className="space-y-1">
              <h3 className="font-cinzel text-base font-bold text-[#F5E6D3]">
                {isAdmin ? "Create New Contest" : "Host a Private Contest"}
              </h3>
              <p className="font-spectral text-xs text-[#BFA98A]">
                Creates a dedicated contest with a shareable invite link so you can add
                rounds, create custom questions, or pull from the Global Library.
              </p>
            </div>

            <form onSubmit={handleCreateContest} className="space-y-4">
              <div>
                <label className="block font-cinzel text-[11px] font-semibold uppercase tracking-[0.5px] text-[#BFA98A] mb-1">
                  Contest Title
                </label>
                <input
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g., Guild Weekly Mock Trial #1"
                  className="w-full h-10 rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 font-spectral text-sm text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-cinzel text-[11px] font-semibold uppercase tracking-[0.5px] text-[#BFA98A] mb-1">
                    Custom Join Code (optional)
                  </label>
                  <input
                    value={newJoinCode}
                    onChange={(e) => setNewJoinCode(e.target.value.toUpperCase())}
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
                      value={newVisibility}
                      onChange={(e) =>
                        setNewVisibility(e.target.value as ContestVisibility)
                      }
                      className="w-full h-10 rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 font-spectral text-xs text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
                    >
                      <option value="public">Public (Directory)</option>
                      <option value="private">Private (Invite Link &amp; Code)</option>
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
                  Description &amp; Rules
                </label>
                <textarea
                  rows={2}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Describe rounds and rules..."
                  className="w-full rounded-[4px] border border-[#462E22] bg-[#110A07] p-3 font-spectral text-sm text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2.5 rounded-[4px] border border-[#462E22] bg-[#110A07] p-3 text-xs text-[#F5E6D3] cursor-pointer hover:border-[#CA8A04]/60">
                <input
                  type="checkbox"
                  checked={newStrict}
                  onChange={(e) => setNewStrict(e.target.checked)}
                  className="accent-[#CA8A04]"
                />
                <span>
                  <strong className="font-cinzel text-[#CA8A04]">
                    Enable Strict Proctoring Mode
                  </strong>{" "}
                  (Fullscreen required during active rounds)
                </span>
              </label>

              {createError && (
                <div className="rounded-[4px] border border-[#B91C1C] bg-[#991B1B]/25 px-3 py-2 font-spectral text-xs text-[#F87171]">
                  {createError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-[4px] border border-[#462E22] bg-[#2A1810] px-4 py-2 font-cinzel text-xs text-[#BFA98A] hover:border-[#CA8A04] hover:text-[#F5E6D3] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating || !newTitle.trim()}
                  className="rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-5 py-2 font-cinzel text-xs font-bold uppercase text-[#110A07] hover:bg-[#B8780A] disabled:opacity-35 cursor-pointer"
                >
                  {creating ? "Creating..." : "Create & Add Rounds →"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}

export default function ContestsPage() {
  return (
    <Suspense
      fallback={
        <div className="p-12 text-center font-spectral text-sm text-[#BFA98A]">
          Loading Contests...
        </div>
      }
    >
      <ContestsHubContent />
    </Suspense>
  );
}
