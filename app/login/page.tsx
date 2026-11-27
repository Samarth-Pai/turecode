"use client";

import { ArrowRight, Code2, Lock, ShieldCheck, Users } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import React, { Suspense, useState } from "react";
import { useUser } from "@/components/UserContext";

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { login, register } = useUser();

  const initialMode = searchParams.get("mode") === "register" ? "register" : "login";
  const redirectTo = searchParams.get("redirect") || "/contests";
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res =
        mode === "login"
          ? await login(email, password)
          : await register({ name, email, password, role: "participant" });
      if (!res.ok) {
        setError(res.error || "Authentication failed");
        return;
      }
      router.push(redirectTo.startsWith("/") ? redirectTo : "/contests");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex-1 flex items-center justify-center px-4 py-12">
      <div className="mx-auto grid w-full max-w-4xl gap-8 lg:grid-cols-12 items-center">
        {/* Left Realm Overview */}
        <div className="hidden lg:flex lg:col-span-6 flex-col space-y-5 pr-4">
          <div className="inline-flex w-fit items-center gap-2 rounded-[2px] border border-[#581C87] bg-[#581C87]/35 px-3 py-1 font-cinzel text-[11px] font-semibold uppercase tracking-[1px] text-[#E9D5FF]">
            <Code2 className="h-3.5 w-3.5 text-[#CA8A04]" />
            TureCode Trials &amp; Arenas
          </div>
          <h1 className="font-cinzel text-3xl font-bold text-[#F5E6D3] leading-[1.2]">
            Compete in Live Trials or Host{" "}
            <span className="text-[#CA8A04]">Private Contests</span>.
          </h1>
          <p className="font-spectral text-sm text-[#BFA98A] leading-[1.7]">
            Every guild account can join invited contests, author custom C/C++/Java/Python
            challenges and LaTeX MCQs, share questions with peers, and include curated
            problems from the Global Library.
          </p>
          <div className="space-y-3 pt-2">
            {[
              {
                icon: Lock,
                title: "Private Invite-Only Contests",
                desc: "Generate one-click invite links and manage multi-round schedules.",
              },
              {
                icon: Users,
                title: "Collaborative Question Sharing",
                desc: "Combine Global Library problems with your own or peer-shared trials.",
              },
              {
                icon: ShieldCheck,
                title: "Sandboxed Execution & Proctoring",
                desc: "Kernel-isolated C fork-server with TLE enforcement & fullscreen guard.",
              },
            ].map((f) => {
              const Icon = f.icon;
              return (
                <div key={f.title} className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border border-[#CA8A04]/40 bg-[#1D110B] text-[#CA8A04]">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="font-cinzel text-xs font-bold text-[#F5E6D3]">
                      {f.title}
                    </div>
                    <div className="font-spectral text-xs text-[#BFA98A]">{f.desc}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right QuestUI Auth Card */}
        <div className="lg:col-span-6 w-full max-w-md mx-auto">
          <div className="rounded-[6px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] shadow-[0_8px_32px_rgba(202,138,4,0.28)] overflow-hidden">
            <div className="grid grid-cols-2 border-b border-[#462E22] bg-[#160C08] p-1.5 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                }}
                className={`rounded-[4px] py-2 font-cinzel text-xs font-semibold uppercase tracking-[1px] transition-all duration-300 cursor-pointer ${
                  mode === "login"
                    ? "bg-[#CA8A04] text-[#110A07] font-bold shadow-[0_1px_3px_rgba(202,138,4,0.2)]"
                    : "text-[#BFA98A] hover:bg-[#2A1810] hover:text-[#F5E6D3]"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setError(null);
                }}
                className={`rounded-[4px] py-2 font-cinzel text-xs font-semibold uppercase tracking-[1px] transition-all duration-300 cursor-pointer ${
                  mode === "register"
                    ? "bg-[#CA8A04] text-[#110A07] font-bold shadow-[0_1px_3px_rgba(202,138,4,0.2)]"
                    : "text-[#BFA98A] hover:bg-[#2A1810] hover:text-[#F5E6D3]"
                }`}
              >
                Create Account
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              {mode === "register" && (
                <div>
                  <label className="block font-spectral text-sm font-medium text-[#F5E6D3] mb-1.5">
                    Full Name
                  </label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Enter your name"
                    className="w-full h-10 rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 py-2 font-spectral text-sm text-[#F5E6D3] placeholder:text-[#BFA98A]/50 hover:border-[#CA8A04] focus:border-2 focus:border-[#CA8A04] focus:ring-[3px] focus:ring-[#CA8A04]/25 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block font-spectral text-sm font-medium text-[#F5E6D3] mb-1.5">
                  Email Address
                </label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full h-10 rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 py-2 font-spectral text-sm text-[#F5E6D3] placeholder:text-[#BFA98A]/50 hover:border-[#CA8A04] focus:border-2 focus:border-[#CA8A04] focus:ring-[3px] focus:ring-[#CA8A04]/25 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-spectral text-sm font-medium text-[#F5E6D3] mb-1.5">
                  Password
                </label>
                <input
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full h-10 rounded-[4px] border border-[#462E22] bg-[#110A07] px-3 py-2 font-spectral text-sm text-[#F5E6D3] placeholder:text-[#BFA98A]/50 hover:border-[#CA8A04] focus:border-2 focus:border-[#CA8A04] focus:ring-[3px] focus:ring-[#CA8A04]/25 focus:outline-none"
                />
              </div>

              {error && (
                <div className="rounded-[4px] border border-[#B91C1C] bg-[#991B1B]/25 px-3 py-2 font-spectral text-xs text-[#F87171]">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] font-cinzel text-xs font-bold uppercase tracking-[1px] text-[#110A07] shadow-[0_2px_8px_rgba(202,138,4,0.25)] hover:bg-[#B8780A] disabled:opacity-35 disabled:cursor-not-allowed transition-all duration-300 cursor-pointer"
              >
                <span>
                  {busy
                    ? "Authenticating..."
                    : mode === "login"
                    ? "Sign In"
                    : "Create Account"}
                </span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="p-10 text-center font-spectral text-sm text-[#BFA98A]">
          Loading Sign In...
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
