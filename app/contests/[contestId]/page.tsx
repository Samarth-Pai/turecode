"use client";

import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Link2,
  Lock,
  Settings,
  ShieldAlert,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useUser } from "@/components/UserContext";
import { formatCountdown, recordServerTime, useSyncedNow } from "@/lib/server-clock";
import {
  canManageContest,
  getRoundStatus,
  type Contest,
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

interface PopulatedRound extends Round {
  questions: Question[];
}

interface ContestDetailPayload {
  contest: Omit<Contest, "rounds"> & { rounds: PopulatedRound[] };
  canManage?: boolean;
  isEnrolled: boolean;
  serverNow?: number;
}

function ContestLobbyContent() {
  const params = useParams<{ contestId: string }>();
  const contestId = params.contestId;
  const { currentUser, joinContestByCode } = useUser();

  const [data, setData] = useState<ContestDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const nowMs = useSyncedNow(clockOffsetMs);

  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinBusy, setJoinBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [editingRoundId, setEditingRoundId] = useState<string | null>(null);
  const [schedStartLocal, setSchedStartLocal] = useState("");
  const [schedEndLocal, setSchedEndLocal] = useState("");
  const [schedDuration, setSchedDuration] = useState(60);
  const [schedBusy, setSchedBusy] = useState(false);
  const [schedNotice, setSchedNotice] = useState<string | null>(null);

  const reloadContest = useCallback(async () => {
    const res = await fetch(`/api/contests/${contestId}`, { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      if (typeof json.serverNow === "number") {
        setClockOffsetMs(recordServerTime(json.serverNow));
      }
      setData(json);
    }
  }, [contestId]);

  useEffect(() => {
    let active = true;
    fetch(`/api/contests/${contestId}`, { cache: "no-store" })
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
  }, [contestId, currentUser?.id]);

  const openScheduleEditor = (round: Round) => {
    if (editingRoundId === round.id) {
      setEditingRoundId(null);
      setSchedNotice(null);
      return;
    }
    setEditingRoundId(round.id);
    setSchedStartLocal(toLocalInputValue(round.startTime));
    setSchedEndLocal(toLocalInputValue(round.endTime));
    setSchedDuration(round.durationMinutes);
    setSchedNotice(null);
  };

  const patchRoundSchedule = async (
    roundId: string,
    payload: Record<string, unknown>,
    msg: string
  ) => {
    setSchedBusy(true);
    setSchedNotice(null);
    try {
      const res = await fetch(`/api/contests/${contestId}/rounds/${roundId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setSchedNotice(json.error || "Failed to update round schedule");
      } else {
        if (json.round) {
          setSchedStartLocal(toLocalInputValue(json.round.startTime));
          setSchedEndLocal(toLocalInputValue(json.round.endTime));
          setSchedDuration(json.round.durationMinutes);
        }
        setSchedNotice(msg);
        await reloadContest();
      }
    } finally {
      setSchedBusy(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    setJoinBusy(true);
    try {
      const res = await joinContestByCode(joinCodeInput);
      if (!res.ok) {
        setJoinError(res.error || "Invalid joining code");
        return;
      }
      setJoinCodeInput("");
      await reloadContest();
    } finally {
      setJoinBusy(false);
    }
  };

  const copyValue = (key: string, val: string) => {
    navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  if (loading && !data) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-12 text-center font-spectral text-sm text-[#BFA98A]">
        Loading contest lobby...
      </main>
    );
  }

  if (!data) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center space-y-4">
        <h1 className="font-cinzel text-xl font-bold text-[#F5E6D3]">
          Contest not found
        </h1>
        <Link
          href="/contests"
          className="font-cinzel text-xs font-semibold uppercase text-[#CA8A04] underline"
        >
          ← Back to Contests
        </Link>
      </main>
    );
  }

  const { contest, isEnrolled } = data;
  const canManage = Boolean(data.canManage) || canManageContest(currentUser, contest);
  const inviteUrl =
    typeof window !== "undefined" && contest.inviteToken
      ? `${window.location.origin}/invite/${contest.inviteToken}`
      : "";

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 space-y-6">
      {/* Header Card */}
      <div className="rounded-[4px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-6 sm:p-7 shadow-[0_4px_16px_rgba(202,138,4,0.22)] space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 flex-1 min-w-[240px]">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/contests"
                className="inline-flex items-center gap-1 font-cinzel text-[11px] font-semibold uppercase tracking-[0.8px] text-[#BFA98A] hover:text-[#CA8A04] mr-1"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Contests
              </Link>

              {contest.visibility === "private" && (
                <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#581C87] bg-[#581C87]/35 px-2.5 py-0.5 font-cinzel text-[10px] uppercase tracking-[1px] text-[#E9D5FF]">
                  <Lock className="h-3 w-3" />
                  Private Contest
                </span>
              )}

              {contest.strictMode && (
                <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#B91C1C]/60 bg-[#991B1B]/20 px-2.5 py-0.5 font-cinzel text-[10px] uppercase tracking-[1px] text-[#FCA5A5]">
                  <ShieldAlert className="h-3 w-3" />
                  Strict Proctoring
                </span>
              )}

              {isEnrolled && currentUser && (
                <span className="inline-flex items-center gap-1 rounded-[2px] bg-[#22C55E]/20 px-2.5 py-0.5 font-cinzel text-[10px] uppercase tracking-[1px] text-[#22C55E]">
                  <CheckCircle2 className="h-3 w-3" />
                  {canManage ? "Host / Organizer" : "Enrolled"}
                </span>
              )}
            </div>

            <h1 className="font-cinzel text-2xl sm:text-3xl font-bold text-[#F5E6D3]">
              {contest.title}
            </h1>
            <p className="font-spectral text-sm text-[#BFA98A] leading-[1.6] max-w-3xl">
              {contest.description}
            </p>
            <p className="font-spectral text-xs text-[#BFA98A]">
              Organized by <strong className="text-[#F5E6D3]">{contest.organizerName}</strong>
            </p>
          </div>

          {canManage && (
            <div className="flex flex-col items-end gap-2 shrink-0">
              <Link
                href={`/moderator?contestId=${contest.id}&tab=rounds`}
                className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-4 py-2 font-cinzel text-xs font-bold uppercase tracking-[0.8px] text-[#110A07] hover:bg-[#B8780A] transition-colors duration-300"
              >
                <Settings className="h-3.5 w-3.5" />
                Manage Contest &amp; Questions
              </Link>

              <div className="flex flex-wrap items-center gap-2">
                {contest.inviteToken && (
                  <button
                    type="button"
                    onClick={() =>
                      copyValue("invite", inviteUrl || `/invite/${contest.inviteToken}`)
                    }
                    className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#581C87] bg-[#581C87]/35 px-3 py-1 font-cinzel text-[10px] font-semibold uppercase tracking-[0.8px] text-[#E9D5FF] hover:bg-[#581C87]/55 cursor-pointer"
                  >
                    {copiedKey === "invite" ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#22C55E]" />
                        Invite Link Copied
                      </>
                    ) : (
                      <>
                        <Link2 className="h-3.5 w-3.5 text-[#CA8A04]" />
                        Copy Invite Link
                      </>
                    )}
                  </button>
                )}

                {contest.joinCode && (
                  <button
                    type="button"
                    onClick={() => copyValue("code", contest.joinCode)}
                    className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#462E22] bg-[#110A07] px-3 py-1 font-fira text-xs text-[#CA8A04] hover:border-[#CA8A04] cursor-pointer"
                  >
                    <span>Code: {contest.joinCode}</span>
                    {copiedKey === "code" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#22C55E]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 text-[#BFA98A]" />
                    )}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Enrollment Gate */}
        {!isEnrolled && (
          <div className="rounded-[4px] border border-[#CA8A04]/50 bg-[#110A07] p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="font-cinzel text-xs font-bold uppercase tracking-[0.8px] text-[#CA8A04]">
                Join Contest to Unlock Rounds
              </div>
              <p className="font-spectral text-xs text-[#BFA98A]">
                {currentUser
                  ? "Enter the joining code provided by your host, or open their direct invite link."
                  : "Sign in first to unlock this contest via invite link or joining code."}
              </p>
            </div>

            {currentUser ? (
              <form onSubmit={handleJoin} className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[#CA8A04]" />
                <input
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                  placeholder="ENTER CODE"
                  className="h-9 w-36 rounded-[4px] border border-[#462E22] bg-[#1D110B] px-3 font-fira text-xs uppercase text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={joinBusy || !joinCodeInput.trim()}
                  className="h-9 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-4 font-cinzel text-xs font-bold uppercase text-[#110A07] hover:bg-[#B8780A] disabled:opacity-35 cursor-pointer"
                >
                  {joinBusy ? "Joining..." : "Unlock"}
                </button>
              </form>
            ) : (
              <Link
                href={`/login?redirect=${encodeURIComponent(`/contests/${contestId}`)}`}
                className="rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-4 py-2 font-cinzel text-xs font-bold uppercase text-[#110A07]"
              >
                Sign In to Join
              </Link>
            )}
            {joinError && (
              <p className="w-full font-spectral text-xs text-[#F87171]">{joinError}</p>
            )}
          </div>
        )}
      </div>

      {/* Scheduled Rounds */}
      <div className="space-y-4">
        <h2 className="font-cinzel text-base font-bold uppercase tracking-[1px] text-[#F5E6D3]">
          Scheduled Rounds ({contest.rounds.length})
        </h2>

        {contest.rounds.length === 0 ? (
          <div className="rounded-[4px] border border-dashed border-[#462E22] bg-[#1D110B] p-10 text-center space-y-3">
            <p className="font-spectral text-sm text-[#BFA98A]">
              No rounds scheduled in this contest yet.
            </p>
            {canManage && (
              <Link
                href={`/moderator?contestId=${contest.id}&tab=rounds`}
                className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-4 py-2 font-cinzel text-xs font-bold uppercase text-[#110A07]"
              >
                + Add Rounds in Contest Studio
              </Link>
            )}
          </div>
        ) : (
          contest.rounds.map((round) => {
            const status = getRoundStatus(round, nowMs);
            const totalPoints = round.questions.reduce((acc, q) => acc + q.points, 0);
            const unlocked = Boolean(currentUser) && (isEnrolled || canManage);
            const canEnter = unlocked && (status === "ACTIVE" || canManage);
            const isEditingSchedule = canManage && editingRoundId === round.id;

            const startMs = new Date(round.startTime).getTime();
            const endMs = new Date(round.endTime).getTime();

            return (
              <div
                key={round.id}
                className="rounded-[4px] border border-[#462E22] bg-[#1D110B] p-5 sm:p-6 shadow-[0_2px_8px_rgba(202,138,4,0.18)] hover:border-[#CA8A04]/60 transition-all duration-300 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-[2px] border px-2.5 py-0.5 font-cinzel text-[10px] font-semibold uppercase tracking-[1px] ${
                          round.type === "coding"
                            ? "border-[#CA8A04]/50 bg-[#CA8A04]/15 text-[#CA8A04]"
                            : "border-[#581C87] bg-[#581C87]/35 text-[#E9D5FF]"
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
                        {status === "ACTIVE"
                          ? "Live Now"
                          : status === "UPCOMING"
                          ? "Upcoming"
                          : "Ended"}
                      </span>

                      <span className="font-fira text-xs text-[#BFA98A]">
                        {round.questions.length} Qs • {totalPoints} pts •{" "}
                        {round.durationMinutes} mins
                      </span>
                    </div>

                    <h3 className="font-cinzel text-lg font-bold text-[#F5E6D3]">
                      {round.title}
                    </h3>
                    {round.description && (
                      <p className="font-spectral text-xs text-[#BFA98A]">
                        {round.description}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[#BFA98A]">
                      <span className="inline-flex items-center gap-1.5 font-fira text-[11px]">
                        <Calendar className="h-3.5 w-3.5 text-[#CA8A04]" />
                        {new Date(round.startTime).toLocaleString()} →{" "}
                        {new Date(round.endTime).toLocaleString()}
                      </span>
                      {nowMs > 0 && status === "UPCOMING" && (
                        <span className="inline-flex items-center gap-1 font-fira text-[11px] text-[#CA8A04]">
                          <Clock className="h-3.5 w-3.5" />
                          Starts in {formatCountdown(startMs - nowMs)}
                        </span>
                      )}
                      {nowMs > 0 && status === "ACTIVE" && (
                        <span className="inline-flex items-center gap-1 font-fira text-[11px] text-[#22C55E]">
                          <Clock className="h-3.5 w-3.5" />
                          Ends in {formatCountdown(endMs - nowMs)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => openScheduleEditor(round)}
                        className="rounded-[4px] border border-[#462E22] bg-[#2A1810] px-3 py-2 font-cinzel text-[11px] font-semibold uppercase tracking-[0.6px] text-[#F5E6D3] hover:border-[#CA8A04] cursor-pointer"
                      >
                        {isEditingSchedule ? "Close Schedule" : "Edit Schedule"}
                      </button>
                    )}

                    {canEnter ? (
                      <Link
                        href={`/contests/${contest.id}/rounds/${round.id}`}
                        className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-4 py-2 font-cinzel text-xs font-bold uppercase tracking-[0.8px] text-[#110A07] hover:bg-[#B8780A] transition-colors duration-300"
                      >
                        {status === "ACTIVE" ? "Enter Round" : "Preview Round"}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#462E22] bg-[#110A07] px-3.5 py-2 font-cinzel text-[11px] font-semibold uppercase text-[#BFA98A]/60">
                        <Lock className="h-3.5 w-3.5" />
                        {!unlocked
                          ? "Join Contest First"
                          : status === "UPCOMING"
                          ? "Not Started"
                          : "Round Ended"}
                      </span>
                    )}
                  </div>
                </div>

                {isEditingSchedule && (
                  <div className="rounded-[4px] border border-[#462E22] bg-[#110A07] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-cinzel text-xs font-bold uppercase tracking-[0.8px] text-[#CA8A04]">
                        Quick Schedule Controls
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={schedBusy}
                          onClick={() =>
                            patchRoundSchedule(
                              round.id,
                              { schedulePreset: "start_now" },
                              "Round is now Live!"
                            )
                          }
                          className="rounded-[2px] border border-[#22C55E]/40 bg-[#22C55E]/15 px-2.5 py-1 font-cinzel text-[10px] font-bold uppercase text-[#22C55E] hover:bg-[#22C55E]/25 cursor-pointer"
                        >
                          Go Live Now (24h)
                        </button>
                        <button
                          type="button"
                          disabled={schedBusy}
                          onClick={() =>
                            patchRoundSchedule(
                              round.id,
                              { schedulePreset: "end_now" },
                              "Round ended."
                            )
                          }
                          className="rounded-[2px] border border-[#462E22] bg-[#1D110B] px-2.5 py-1 font-cinzel text-[10px] font-semibold uppercase text-[#BFA98A] hover:border-[#CA8A04] hover:text-[#F5E6D3] cursor-pointer"
                        >
                          End Now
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
                          value={schedStartLocal}
                          onChange={(e) => setSchedStartLocal(e.target.value)}
                          className="w-full rounded-[4px] border border-[#462E22] bg-[#1D110B] px-2.5 py-1.5 font-fira text-xs text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-cinzel text-[10px] uppercase text-[#BFA98A] mb-1">
                          End Time
                        </label>
                        <input
                          type="datetime-local"
                          value={schedEndLocal}
                          onChange={(e) => setSchedEndLocal(e.target.value)}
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
                          value={schedDuration}
                          onChange={(e) => setSchedDuration(Number(e.target.value) || 60)}
                          className="w-full rounded-[4px] border border-[#462E22] bg-[#1D110B] px-2.5 py-1.5 font-fira text-xs text-[#F5E6D3] focus:border-[#CA8A04] focus:outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={schedBusy}
                        onClick={() =>
                          patchRoundSchedule(
                            round.id,
                            {
                              startTime: new Date(schedStartLocal).toISOString(),
                              endTime: new Date(schedEndLocal).toISOString(),
                              durationMinutes: schedDuration,
                            },
                            "Schedule updated."
                          )
                        }
                        className="rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-3 py-2 font-cinzel text-xs font-bold uppercase text-[#110A07] hover:bg-[#B8780A] cursor-pointer"
                      >
                        Save Schedule
                      </button>
                    </div>
                    {schedNotice && (
                      <div className="font-spectral text-xs text-[#22C55E]">
                        {schedNotice}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </main>
  );
}

export default function ContestDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="p-12 text-center font-spectral text-sm text-[#BFA98A]">
          Loading Contest...
        </div>
      }
    >
      <ContestLobbyContent />
    </Suspense>
  );
}
