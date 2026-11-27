"use client";

import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Code2,
  Cpu,
  Globe,
  KeyRound,
  Layers,
  Link2,
  Lock,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trophy,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useEffect, useState } from "react";
import { useUser } from "@/components/UserContext";
import { recordServerTime, useSyncedNow } from "@/lib/server-clock";
import { getRoundStatus, type Contest } from "@/lib/types";

interface LandingPayload {
  contests: Contest[];
  serverNow?: number;
  stats: {
    totalContests: number;
    totalQuestions: number;
    totalSubmissions: number;
  };
}

export default function LandingPage() {
  const router = useRouter();
  const { currentUser, joinContestByCode } = useUser();

  const [data, setData] = useState<LandingPayload | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const nowMs = useSyncedNow(clockOffsetMs);

  const [joinCode, setJoinCode] = useState("");
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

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
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [currentUser?.id]);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    if (!currentUser) {
      router.push(`/login?redirect=/contests`);
      return;
    }
    setJoinError(null);
    setJoinBusy(true);
    try {
      const res = await joinContestByCode(joinCode.trim().toUpperCase());
      if (!res.ok) {
        setJoinError(res.error || "Invalid joining code");
        return;
      }
      if (res.contestId) {
        router.push(`/contests/${res.contestId}`);
      }
    } finally {
      setJoinBusy(false);
    }
  };

  const featuredContests = (data?.contests ?? [])
    .filter((c) => c.visibility !== "private")
    .slice(0, 3);

  return (
    <main className="flex-1">
      {/* QuestUI Hero Banner */}
      <section className="border-b border-[#462E22] bg-[radial-gradient(ellipse_75%_60%_at_50%_-15%,rgba(202,138,4,0.16),transparent)]">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20">
          <div className="grid gap-10 lg:grid-cols-12 items-center">
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2 rounded-[2px] border border-[#581C87] bg-[#581C87]/35 px-3 py-1 font-cinzel text-[11px] font-semibold uppercase tracking-[1px] text-[#E9D5FF]">
                <Sparkles className="h-3.5 w-3.5 text-[#CA8A04]" />
                Multi-Round Coding Trials &amp; Private Arenas
              </div>

              <h1 className="font-cinzel text-3xl sm:text-[42px] font-bold leading-[1.15] text-[#F5E6D3]">
                Host Private Technical Trials &amp;{" "}
                <span className="text-[#CA8A04]">Prove Your Craft</span>
              </h1>

              <p className="max-w-2xl font-spectral text-base sm:text-lg text-[#BFA98A] leading-[1.7]">
                Create private invite-only contests, pull problems from the Global
                Library or your own shared collection, and run timed MCQ and C/C++/Java/Python
                trials in a strictly proctored Landlock sandbox.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href="/contests"
                  className="inline-flex items-center gap-2 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-6 py-3 font-cinzel text-xs sm:text-sm font-bold uppercase tracking-[1px] text-[#110A07] shadow-[0_2px_10px_rgba(202,138,4,0.3)] hover:bg-[#B8780A] transition-all duration-300"
                >
                  Explore Contests
                  <ArrowRight className="h-4 w-4" />
                </Link>

                <Link
                  href={currentUser ? "/contests?create=1" : "/login?mode=register"}
                  className="inline-flex items-center gap-2 rounded-[4px] border border-[#CA8A04] bg-[#1D110B] px-6 py-3 font-cinzel text-xs sm:text-sm font-semibold uppercase tracking-[1px] text-[#CA8A04] hover:bg-[#2A1810] transition-all duration-300"
                >
                  <Lock className="h-4 w-4" />
                  {currentUser ? "Host Private Contest" : "Forge Free Account"}
                </Link>
              </div>

              {/* Realm Telemetry Counters */}
              <div className="grid grid-cols-3 gap-4 max-w-lg pt-5 border-t border-[#462E22]">
                <div>
                  <div className="font-fira text-2xl font-bold text-[#F5E6D3]">
                    {data?.stats.totalContests ?? "—"}
                  </div>
                  <div className="font-cinzel text-[10px] uppercase tracking-[1px] text-[#BFA98A]">
                    Public Contests
                  </div>
                </div>
                <div>
                  <div className="font-fira text-2xl font-bold text-[#CA8A04]">
                    {data?.stats.totalQuestions ?? "—"}
                  </div>
                  <div className="font-cinzel text-[10px] uppercase tracking-[1px] text-[#BFA98A]">
                    Global Trials
                  </div>
                </div>
                <div>
                  <div className="font-fira text-2xl font-bold text-[#22C55E]">4</div>
                  <div className="font-cinzel text-[10px] uppercase tracking-[1px] text-[#BFA98A]">
                    Native Runtimes
                  </div>
                </div>
              </div>
            </div>

            {/* Right Interactive Guild Gate Card */}
            <div className="lg:col-span-5">
              <div className="rounded-[4px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-6 shadow-[0_4px_20px_rgba(202,138,4,0.22)] space-y-5">
                <div className="flex items-start gap-3 border-b border-[#462E22] pb-4">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] border border-[#CA8A04]/40 bg-[#2A1810] text-[#CA8A04]">
                    <KeyRound className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="font-cinzel text-base font-bold text-[#F5E6D3]">
                      Have a Guild Joining Code?
                    </h2>
                    <p className="font-spectral text-xs text-[#BFA98A] mt-0.5">
                      Enter the code shared by your contest host or use a direct invite link.
                    </p>
                  </div>
                </div>

                <form onSubmit={handleJoin} className="space-y-3">
                  <div className="flex gap-2">
                    <input
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                      placeholder="E.G. TURE-4"
                      className="h-10 flex-1 rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 font-fira text-xs font-semibold uppercase text-[#F5E6D3] placeholder:text-[#BFA98A]/50 hover:border-[#CA8A04] focus:border-2 focus:border-[#CA8A04] focus:ring-[3px] focus:ring-[#CA8A04]/25 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={joinBusy || !joinCode.trim()}
                      className="h-10 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-5 font-cinzel text-xs font-bold uppercase tracking-[1px] text-[#110A07] hover:bg-[#B8780A] disabled:opacity-35 cursor-pointer transition-all duration-300"
                    >
                      {joinBusy ? "..." : "Enter"}
                    </button>
                  </div>
                  {joinError && (
                    <div className="rounded-[4px] border border-[#B91C1C] bg-[#991B1B]/25 px-3 py-2 font-spectral text-xs text-[#F87171]">
                      {joinError}
                    </div>
                  )}
                </form>

                <div className="rounded-[4px] border border-[#462E22] bg-[#110A07] p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-cinzel text-[11px] font-semibold uppercase tracking-[0.8px] text-[#CA8A04] flex items-center gap-1.5">
                      <Terminal className="h-3.5 w-3.5" />
                      Supported Runtimes
                    </span>
                    <span className="rounded-[2px] border border-[#581C87] bg-[#581C87]/35 px-2 py-0.5 font-fira text-[10px] text-[#E9D5FF]">
                      Landlock Jailed
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-fira text-xs">
                    {[
                      { name: "C (GCC 16)", flag: "-O2" },
                      { name: "C++ (G++ 16)", flag: "-std=c++20" },
                      { name: "Java 27", flag: "-Xmx256m" },
                      { name: "Python 3", flag: "Isolated" },
                    ].map((lang) => (
                      <div
                        key={lang.name}
                        className="flex items-center justify-between rounded-[4px] border border-[#462E22] bg-[#160C08] px-3 py-2"
                      >
                        <span className="text-[#F5E6D3]">{lang.name}</span>
                        <span className="text-[10px] text-[#BFA98A]">{lang.flag}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs text-[#BFA98A]">
                  <span className="flex items-center gap-1.5 font-spectral">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#22C55E]" />
                    Auto-saved drafts &amp; synced server clock
                  </span>
                  <Link
                    href="/sandbox-status"
                    className="font-cinzel text-[11px] font-semibold uppercase tracking-[0.6px] text-[#CA8A04] hover:underline"
                  >
                    Sandbox Health →
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3-Step Workflow Section */}
      <section className="border-b border-[#462E22] py-14 sm:py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 space-y-10">
          <div className="max-w-2xl space-y-2">
            <span className="font-cinzel text-[11px] font-bold uppercase tracking-[1.2px] text-[#CA8A04]">
              Organized Contest Workflow
            </span>
            <h2 className="font-cinzel text-2xl sm:text-3xl font-bold text-[#F5E6D3]">
              Built for Coding Guilds, Assessments &amp; Peer Practice
            </h2>
            <p className="font-spectral text-sm text-[#BFA98A]">
              Any member can forge a private contest in seconds, combine Global Library
              trials with custom problems, and share an invite link.
            </p>
          </div>

          <div className="grid gap-6 md:grid-cols-3">
            {[
              {
                step: "I",
                icon: BookOpen,
                title: "Forge or Pick Trials",
                desc: "Author C/C++/Java/Python coding tasks with DSL stubs and HackerRank .zip test cases, craft LaTeX MCQs, or import from the Global Library.",
              },
              {
                step: "II",
                icon: Link2,
                title: "Share Private Invite Links",
                desc: "Create a private contest, configure timed MCQ & Coding rounds, toggle Strict Mode proctoring, and distribute a single invite link or code.",
              },
              {
                step: "III",
                icon: Trophy,
                title: "Automated Verdict & Ranks",
                desc: "Submissions run in a pre-warmed C fork-server with per-case TLE enforcement, MCQ auto-submit on timeout, and live solve-time leaderboards.",
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.step}
                  className="rounded-[4px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-6 shadow-[0_2px_8px_rgba(202,138,4,0.2)] space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-[4px] border border-[#CA8A04]/40 bg-[#2A1810] text-[#CA8A04]">
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="rounded-[2px] border border-[#462E22] bg-[#110A07] px-2.5 py-0.5 font-cinzel text-[11px] font-bold text-[#CA8A04]">
                      STAGE {item.step}
                    </span>
                  </div>
                  <h3 className="font-cinzel text-base font-bold text-[#F5E6D3]">
                    {item.title}
                  </h3>
                  <p className="font-spectral text-sm text-[#BFA98A] leading-[1.6]">
                    {item.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Platform Capabilities Grid */}
      <section className="border-b border-[#462E22] bg-[#160C08] py-14 sm:py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 space-y-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <span className="font-cinzel text-[11px] font-bold uppercase tracking-[1.2px] text-[#CA8A04]">
                Platform Arsenal
              </span>
              <h2 className="font-cinzel text-2xl sm:text-3xl font-bold text-[#F5E6D3]">
                Crafted for Fairness &amp; Speed
              </h2>
            </div>
            <Link
              href="/moderator?tab=bank"
              className="font-cinzel text-xs font-semibold uppercase tracking-[0.8px] text-[#CA8A04] hover:underline"
            >
              Open Question Library →
            </Link>
          </div>

          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                icon: Globe,
                title: "Global Question Library",
                desc: "Website admins curate global MCQ and Coding trials that every user can include inside their private contests.",
              },
              {
                icon: Users,
                title: "HackerRank-Style Access Sharing",
                desc: "Your questions stay private by default — optionally grant access to the website admin or specific collaborators via email or @handle.",
              },
              {
                icon: Code2,
                title: "Multi-Language DSL Stubs",
                desc: "Write one DSL signature and generate locked I/O harnesses across C, C++, Java, and Python.",
              },
              {
                icon: ShieldCheck,
                title: "Contest-Wide Proctoring",
                desc: "Strict Mode enforces fullscreen during active rounds, blocks Escape exits, preserves drafts, and records violations.",
              },
              {
                icon: Layers,
                title: "Sectioned MCQs & ZIP Cases",
                desc: "Group MCQs into sections with full LaTeX support and bulk-import input00.txt/output00.txt archives.",
              },
              {
                icon: Cpu,
                title: "Rootless Sandbox & TLE",
                desc: "Kernel-isolated fork-server enforces strict CPU rlimits, wall alarms, and memory caps with near-instant dispatch.",
              },
            ].map((feat) => {
              const Icon = feat.icon;
              return (
                <div
                  key={feat.title}
                  className="rounded-[4px] border border-[#462E22] bg-[#1D110B] p-5 space-y-2.5 hover:border-[#CA8A04]/60 transition-colors duration-300"
                >
                  <div className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 text-[#CA8A04] shrink-0" />
                    <h3 className="font-cinzel text-sm font-bold text-[#F5E6D3]">
                      {feat.title}
                    </h3>
                  </div>
                  <p className="font-spectral text-xs text-[#BFA98A] leading-[1.6]">
                    {feat.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Featured Public Contests */}
      <section className="py-14 sm:py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 space-y-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-cinzel text-2xl font-bold text-[#F5E6D3]">
                Active &amp; Featured Public Contests
              </h2>
              <p className="font-spectral text-sm text-[#BFA98A] mt-1">
                Enter an official arena or open the Contests Hub to manage your private invites.
              </p>
            </div>
            <Link
              href="/contests"
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#CA8A04] bg-[#1D110B] px-4 py-2 font-cinzel text-xs font-semibold uppercase tracking-[0.8px] text-[#CA8A04] hover:bg-[#2A1810] transition-colors duration-300"
            >
              View All Contests
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {featuredContests.length === 0 ? (
            <div className="rounded-[4px] border border-[#462E22] bg-[#1D110B] p-10 text-center space-y-3">
              <p className="font-spectral text-sm text-[#BFA98A]">
                {data ? "No public contests published yet." : "Loading contests..."}
              </p>
              <Link
                href={currentUser ? "/contests?create=1" : "/login"}
                className="inline-flex items-center gap-2 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-4 py-2 font-cinzel text-xs font-bold uppercase text-[#110A07]"
              >
                Host a Contest
              </Link>
            </div>
          ) : (
            <div className="grid gap-5 md:grid-cols-3">
              {featuredContests.map((contest) => {
                const statuses = contest.rounds.map((r) => getRoundStatus(r, nowMs));
                const isLive = statuses.includes("ACTIVE");
                const isUpcoming = !isLive && statuses.includes("UPCOMING");

                return (
                  <div
                    key={contest.id}
                    className="rounded-[4px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-5 shadow-[0_2px_8px_rgba(202,138,4,0.2)] hover:border-[#CA8A04]/70 hover:shadow-[0_4px_16px_rgba(202,138,4,0.28)] transition-all duration-300 flex flex-col justify-between space-y-5"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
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
                        <span className="font-fira text-[11px] text-[#BFA98A]">
                          {contest.rounds.length} Round
                          {contest.rounds.length === 1 ? "" : "s"}
                        </span>
                      </div>

                      <h3 className="font-cinzel text-base font-bold text-[#F5E6D3] line-clamp-1">
                        {contest.title}
                      </h3>
                      <p className="font-spectral text-xs text-[#BFA98A] line-clamp-2 leading-[1.6]">
                        {contest.description}
                      </p>
                    </div>

                    <div className="flex items-center justify-between border-t border-[#462E22] pt-3.5">
                      <span className="font-spectral text-xs text-[#BFA98A] truncate max-w-[140px]">
                        by {contest.organizerName}
                      </span>
                      <Link
                        href={`/contests/${contest.id}`}
                        className="inline-flex items-center gap-1 font-cinzel text-xs font-bold uppercase tracking-[0.6px] text-[#CA8A04] hover:text-[#DAA520]"
                      >
                        Enter
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[#462E22] bg-[#160C08] py-7">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 sm:px-6 font-spectral text-xs text-[#BFA98A]">
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4 text-[#CA8A04]" />
            <span className="font-cinzel font-bold text-[#F5E6D3]">TureCode</span>
            <span>• Trials, Private Contests &amp; Sandboxed Coding Arenas</span>
          </div>
          <div className="flex items-center gap-5 font-cinzel text-[11px] uppercase tracking-[0.8px]">
            <Link href="/contests" className="hover:text-[#CA8A04]">
              Contests
            </Link>
            <Link href="/moderator?tab=bank" className="hover:text-[#CA8A04]">
              Question Library
            </Link>
            <Link href="/sandbox-status" className="hover:text-[#CA8A04]">
              Sandbox
            </Link>
          </div>
        </div>
      </footer>
    </main>
  );
}
