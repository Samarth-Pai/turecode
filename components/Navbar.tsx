"use client";

import {
  BookOpen,
  ChevronDown,
  Code2,
  Cpu,
  KeyRound,
  Layers,
  LogIn,
  LogOut,
  Menu,
  Plus,
  Trophy,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import React, { useEffect, useRef, useState } from "react";
import { useUser } from "./UserContext";

export function Navbar() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { currentUser, joinContestByCode, logout, loading } = useUser();

  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinFeedback, setJoinFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const profileRef = useRef<HTMLDivElement | null>(null);
  const joinRef = useRef<HTMLDivElement | null>(null);

  const isAdmin = currentUser?.role === "moderator";
  const currentTab = searchParams.get("tab") || "rounds";
  const activeContestId = (() => {
    const fromQuery = searchParams.get("contestId");
    if (fromQuery) return fromQuery;
    const match = pathname.match(/^\/contests\/([^/]+)/);
    if (match?.[1]) return match[1];
    return "";
  })();
  const contestQueryPrefix = activeContestId
    ? `contestId=${encodeURIComponent(activeContestId)}&`
    : "";

  const inLiveRoundArena = pathname.includes("/rounds/");

  const contextLabel = (() => {
    if (inLiveRoundArena) return "Live Trial Arena";
    if (pathname.startsWith("/contests/")) return "Contest Lobby";
    if (pathname.startsWith("/contests")) return "Contests Hub";
    if (pathname.startsWith("/invite/")) return "Guild Invitation";
    if (pathname.startsWith("/moderator")) {
      if (currentTab === "bank" || currentTab === "dsl") return "Question Library";
      if (currentTab === "submissions") return "Submissions";
      if (currentTab === "leaderboard") return "Leaderboard";
      return "Contest Studio";
    }
    if (pathname.startsWith("/sandbox-status")) return "Landlock Sandbox";
    if (pathname.startsWith("/login")) return "Guild Gate";
    return "Realm Hub";
  })();

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
      if (joinRef.current && !joinRef.current.contains(e.target as Node)) {
        setJoinOpen(false);
      }
    };
    window.addEventListener("mousedown", handleClickOutside);
    return () => window.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleLogout = async () => {
    setProfileOpen(false);
    setMobileOpen(false);
    await logout();
    router.push("/");
  };

  const handleQuickJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCodeInput.trim()) return;
    if (!currentUser) {
      router.push("/login");
      return;
    }
    setJoinBusy(true);
    setJoinFeedback(null);
    try {
      const res = await joinContestByCode(joinCodeInput.trim().toUpperCase());
      if (!res.ok) {
        setJoinFeedback({ ok: false, text: res.error || "Invalid joining code" });
      } else {
        setJoinFeedback({
          ok: true,
          text: `Joined ${res.contestTitle || "contest"}!`,
        });
        setJoinCodeInput("");
        if (res.contestId) {
          setTimeout(() => {
            setJoinOpen(false);
            setJoinFeedback(null);
            router.push(`/contests/${res.contestId}`);
          }, 400);
        }
      }
    } finally {
      setJoinBusy(false);
    }
  };

  const navItems = [
    {
      href: "/contests",
      label: "Contests",
      icon: Trophy,
      active: pathname === "/contests" || pathname.startsWith("/contests/"),
    },
    ...(currentUser
      ? [
          {
            href: `/moderator?${contestQueryPrefix}tab=rounds`,
            label: isAdmin ? "Contest Studio" : "My Studio",
            icon: Layers,
            active: pathname.startsWith("/moderator") && currentTab !== "bank",
          },
          {
            href: "/moderator?tab=bank",
            label: "Question Library",
            icon: BookOpen,
            active: pathname.startsWith("/moderator") && currentTab === "bank",
          },
        ]
      : []),
    {
      href: "/sandbox-status",
      label: "Sandbox",
      icon: Cpu,
      active: pathname.startsWith("/sandbox-status"),
    },
  ];

  return (
    <header className="sticky top-0 z-40 h-16 border-b border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#160C08] shadow-[0_2px_12px_rgba(0,0,0,0.65)]">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        {/* Left: Brand & Navigation */}
        <div className="flex items-center gap-4 min-w-0">
          <Link
            href={inLiveRoundArena && activeContestId ? `/contests/${activeContestId}` : "/"}
            className="flex items-center gap-2.5 group shrink-0"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-[4px] border border-[#DAA520] bg-[#CA8A04] text-[#110A07] shadow-[0_0_14px_rgba(202,138,4,0.3)] transition-all duration-300 group-hover:bg-[#B8780A]">
              <Code2 className="h-5 w-5" />
            </div>
            <div className="flex flex-col leading-none">
              <span className="font-cinzel text-base sm:text-lg font-bold tracking-wider text-[#F5E6D3]">
                TureCode
              </span>
              <span className="font-cinzel text-[9px] font-semibold uppercase tracking-[1.4px] text-[#CA8A04]">
                {contextLabel}
              </span>
            </div>
          </Link>

          <span className="hidden md:inline-block h-6 w-px bg-[#462E22]" />

          {!inLiveRoundArena && (
            <nav className="hidden md:flex items-center gap-1.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`whitespace-nowrap inline-flex items-center gap-1.5 rounded-[4px] px-3 py-1.5 font-cinzel text-xs font-semibold uppercase tracking-[0.8px] transition-all duration-300 ${
                      item.active
                        ? "border border-[#CA8A04] bg-[#2A1810] text-[#F5E6D3] shadow-[0_0_16px_rgba(202,138,4,0.22)]"
                        : "border border-transparent text-[#BFA98A] hover:bg-[#2A1810]/70 hover:text-[#F5E6D3]"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 text-[#CA8A04] shrink-0" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          )}
        </div>

        {/* Right: Quick Join, Host Contest & Account */}
        <div className="flex items-center gap-2.5">
          {!inLiveRoundArena && (
            <div ref={joinRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setJoinOpen((v) => !v);
                  setJoinFeedback(null);
                }}
                className="whitespace-nowrap inline-flex items-center gap-1.5 rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 py-1.5 font-cinzel text-[11px] font-semibold uppercase tracking-[0.8px] text-[#CA8A04] hover:border-[#CA8A04] transition-colors duration-300 cursor-pointer"
                title="Enter a contest with a joining code"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Join Code</span>
              </button>

              {joinOpen && (
                <div className="absolute right-0 mt-2 w-72 rounded-[6px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-4 shadow-[0_8px_32px_rgba(202,138,4,0.28)] z-50">
                  <form onSubmit={handleQuickJoin} className="space-y-2.5">
                    <div className="font-cinzel text-[11px] font-bold uppercase tracking-[1px] text-[#F5E6D3]">
                      Enter Joining Code
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        value={joinCodeInput}
                        onChange={(e) =>
                          setJoinCodeInput(e.target.value.toUpperCase())
                        }
                        placeholder="E.G. TURE-4"
                        className="min-w-0 flex-1 rounded-[4px] border border-[#462E22] bg-[#110A07] px-2.5 py-1.5 font-fira text-xs uppercase text-[#F5E6D3] placeholder:text-[#BFA98A]/50 focus:border-[#CA8A04] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={joinBusy || !joinCodeInput.trim()}
                        className="rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-3 py-1.5 font-cinzel text-[11px] font-bold uppercase text-[#110A07] hover:bg-[#B8780A] disabled:opacity-35 cursor-pointer transition-colors duration-300"
                      >
                        {joinBusy ? "..." : "Join"}
                      </button>
                    </div>
                    {joinFeedback && (
                      <div
                        className={`font-spectral text-xs ${
                          joinFeedback.ok ? "text-[#22C55E]" : "text-[#F87171]"
                        }`}
                      >
                        {joinFeedback.text}
                      </div>
                    )}
                  </form>
                </div>
              )}
            </div>
          )}

          {currentUser && !inLiveRoundArena && (
            <Link
              href="/contests?create=1"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-3 py-1.5 font-cinzel text-[11px] font-bold uppercase tracking-[0.8px] text-[#110A07] shadow-[0_1px_4px_rgba(202,138,4,0.25)] hover:bg-[#B8780A] transition-colors duration-300"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Host Contest</span>
            </Link>
          )}

          {loading ? (
            <div className="h-8 w-24 animate-pulse rounded-[4px] bg-[#2A1810]" />
          ) : currentUser ? (
            <div ref={profileRef} className="relative">
              <button
                type="button"
                onClick={() => setProfileOpen((v) => !v)}
                className="flex items-center gap-2 rounded-[4px] border border-[#462E22] bg-[#110A07] px-2.5 py-1.5 hover:border-[#CA8A04]/70 transition-colors duration-300 cursor-pointer"
              >
                <div className="flex h-6 w-6 items-center justify-center rounded-full border border-[#DAA520] bg-[#CA8A04] font-cinzel text-[11px] font-bold text-[#110A07] uppercase">
                  {currentUser.name.charAt(0)}
                </div>
                <div className="hidden sm:block text-left leading-tight">
                  <div className="font-spectral text-xs font-semibold text-[#F5E6D3] max-w-[120px] truncate">
                    {currentUser.name}
                  </div>
                  <div className="font-fira text-[10px] text-[#BFA98A]">
                    @{currentUser.handle}
                  </div>
                </div>
                <ChevronDown className="h-3.5 w-3.5 text-[#BFA98A]" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-60 rounded-[6px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-2 shadow-[0_8px_32px_rgba(202,138,4,0.28)] z-50">
                  <div className="border-b border-[#462E22] px-3 py-2.5">
                    <div className="font-cinzel text-xs font-bold text-[#F5E6D3] truncate">
                      {currentUser.name}
                    </div>
                    <div className="font-fira text-[11px] text-[#BFA98A] truncate">
                      {currentUser.email}
                    </div>
                    <span
                      className={`mt-1.5 inline-flex items-center rounded-[2px] px-2 py-0.5 font-cinzel text-[10px] font-semibold uppercase tracking-[0.8px] ${
                        isAdmin
                          ? "border border-[#581C87] bg-[#581C87]/35 text-[#E9D5FF]"
                          : "bg-[#CA8A04]/20 text-[#CA8A04]"
                      }`}
                    >
                      {isAdmin ? "Website Admin" : "Guild Member & Host"}
                    </span>
                  </div>

                  <div className="py-1 space-y-0.5">
                    <Link
                      href="/contests?filter=mine"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2 rounded-[4px] px-3 py-2 font-spectral text-xs font-medium text-[#F5E6D3] hover:bg-[#2A1810]"
                    >
                      <Trophy className="h-3.5 w-3.5 text-[#CA8A04]" />
                      My Hosted Contests
                    </Link>
                    <Link
                      href="/moderator?tab=bank"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2 rounded-[4px] px-3 py-2 font-spectral text-xs font-medium text-[#F5E6D3] hover:bg-[#2A1810]"
                    >
                      <BookOpen className="h-3.5 w-3.5 text-[#CA8A04]" />
                      Question Library &amp; Sharing
                    </Link>
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="flex w-full items-center gap-2 rounded-[4px] px-3 py-2 font-spectral text-xs font-medium text-[#F87171] hover:bg-[#991B1B]/25 cursor-pointer"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Sign Out
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 py-1.5 font-cinzel text-[11px] font-semibold uppercase tracking-[0.8px] text-[#BFA98A] hover:border-[#CA8A04] hover:text-[#F5E6D3] transition-colors duration-300"
              >
                <LogIn className="h-3.5 w-3.5 text-[#CA8A04]" />
                Sign In
              </Link>
              <Link
                href="/login?mode=register"
                className="inline-flex items-center rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-3.5 py-1.5 font-cinzel text-[11px] font-bold uppercase tracking-[0.8px] text-[#110A07] hover:bg-[#B8780A] transition-colors duration-300"
              >
                Register
              </Link>
            </div>
          )}

          {!inLiveRoundArena && (
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="md:hidden rounded-[4px] border border-[#462E22] bg-[#110A07] p-2 text-[#BFA98A] hover:border-[#CA8A04] hover:text-[#F5E6D3]"
              aria-label="Toggle Menu"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          )}
        </div>
      </div>

      {mobileOpen && !inLiveRoundArena && (
        <div className="md:hidden border-b border-[#462E22] bg-[#160C08] px-4 py-3 space-y-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center gap-2.5 rounded-[4px] px-3 py-2 font-cinzel text-xs font-semibold uppercase tracking-[0.8px] ${
                  item.active
                    ? "border border-[#CA8A04] bg-[#2A1810] text-[#F5E6D3]"
                    : "text-[#BFA98A] hover:bg-[#2A1810]/60 hover:text-[#F5E6D3]"
                }`}
              >
                <Icon className="h-4 w-4 text-[#CA8A04]" />
                {item.label}
              </Link>
            );
          })}
          {currentUser && (
            <Link
              href="/contests?create=1"
              onClick={() => setMobileOpen(false)}
              className="flex items-center justify-center gap-1.5 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-3 py-2 font-cinzel text-xs font-bold uppercase text-[#110A07] mt-2"
            >
              <Plus className="h-4 w-4" />
              Host Private Contest
            </Link>
          )}
        </div>
      )}
    </header>
  );
}
