"use client";

import { Globe, ShieldCheck, Trash2, UserPlus, Users, X } from "lucide-react";
import React, { useState } from "react";
import { useUser } from "@/components/UserContext";
import {
  getQuestionSummary,
  isGlobalQuestion,
  type Question,
} from "@/lib/types";

interface QuestionAccessModalProps {
  question: Question;
  onClose: () => void;
  onUpdated: (updated: Question) => void;
}

export function QuestionAccessModal({
  question,
  onClose,
  onUpdated,
}: QuestionAccessModalProps) {
  const { currentUser } = useUser();
  const [localQ, setLocalQ] = useState<Question>(question);
  const [identifier, setIdentifier] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  const isAdmin = currentUser?.role === "moderator";
  const isOwner = Boolean(currentUser && localQ.ownerId === currentUser.id);
  const globalActive = isGlobalQuestion(localQ);

  const runAction = async (payload: Record<string, unknown>, okMsg?: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/questions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: localQ.id, ...payload }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error || "Failed to update access" });
        return false;
      }
      if (data.question) {
        setLocalQ(data.question);
        onUpdated(data.question);
      }
      if (okMsg) setFeedback({ ok: true, text: okMsg });
      return true;
    } finally {
      setBusy(false);
    }
  };

  const handleAddCollaborator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim()) return;
    const ok = await runAction(
      { action: "add_collaborator", identifier: identifier.trim() },
      `Granted question access to "${identifier.trim()}".`
    );
    if (ok) setIdentifier("");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#110A07]/85 p-4 backdrop-blur-md">
      <div className="w-full max-w-lg rounded-[6px] border border-[#462E22] border-t-2 border-t-[#CA8A04] bg-[#1D110B] p-6 shadow-[0_8px_32px_rgba(202,138,4,0.3)] space-y-5 font-spectral text-[#F5E6D3]">
        <div className="flex items-start justify-between gap-3 border-b border-[#462E22] pb-4">
          <div className="space-y-1 min-w-0">
            <div className="inline-flex items-center gap-1.5 font-cinzel text-[11px] font-bold uppercase tracking-[1px] text-[#CA8A04]">
              <Users className="h-3.5 w-3.5" />
              Question Access &amp; Collaborators
            </div>
            <h3 className="font-cinzel text-base font-bold text-[#F5E6D3] truncate">
              {getQuestionSummary(localQ, 80)}
            </h3>
            <p className="font-spectral text-xs text-[#BFA98A]">
              Created by{" "}
              <strong className="text-[#F5E6D3]">
                {localQ.ownerName || "Global Guild Library"}
              </strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[4px] border border-[#462E22] bg-[#110A07] p-1.5 text-[#BFA98A] hover:border-[#CA8A04] hover:text-[#F5E6D3] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4">
          {isAdmin && (
            <label className="flex items-start justify-between gap-3 rounded-[4px] border border-[#462E22] bg-[#110A07] p-4 cursor-pointer hover:border-[#CA8A04]/60 transition-colors">
              <div className="flex items-start gap-3">
                <Globe className="h-4 w-4 text-[#22C55E] mt-0.5 shrink-0" />
                <div>
                  <div className="font-cinzel text-xs font-bold uppercase tracking-[0.5px] text-[#F5E6D3]">
                    Publish in Global Question Library
                  </div>
                  <div className="font-spectral text-xs text-[#BFA98A] mt-0.5">
                    Allows any user on the platform to include this question in their own private contests.
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                disabled={busy}
                checked={globalActive}
                onChange={(e) =>
                  void runAction(
                    { action: "toggle_global", isGlobal: e.target.checked },
                    e.target.checked
                      ? "Published to Global Library."
                      : "Removed from Global Library."
                  )
                }
                className="accent-[#CA8A04] h-4 w-4 mt-1"
              />
            </label>
          )}

          {(isOwner || isAdmin) && !globalActive && (
            <label className="flex items-start justify-between gap-3 rounded-[4px] border border-[#462E22] bg-[#110A07] p-4 cursor-pointer hover:border-[#CA8A04]/60 transition-colors">
              <div className="flex items-start gap-3">
                <ShieldCheck className="h-4 w-4 text-[#CA8A04] mt-0.5 shrink-0" />
                <div>
                  <div className="font-cinzel text-xs font-bold uppercase tracking-[0.5px] text-[#F5E6D3]">
                    Allow Website Admin (Moderator) Access
                  </div>
                  <div className="font-spectral text-xs text-[#BFA98A] mt-0.5">
                    Grants the platform admin permission to inspect, use, or promote this question to the Global Library.
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                disabled={busy}
                checked={Boolean(localQ.allowModeratorAccess)}
                onChange={(e) =>
                  void runAction(
                    {
                      action: "toggle_moderator_access",
                      allowModeratorAccess: e.target.checked,
                    },
                    e.target.checked
                      ? "Website Admin access enabled."
                      : "Website Admin access revoked."
                  )
                }
                className="accent-[#CA8A04] h-4 w-4 mt-1"
              />
            </label>
          )}

          <div className="rounded-[4px] border border-[#462E22] bg-[#110A07] p-4 space-y-3">
            <div>
              <div className="font-cinzel text-xs font-bold uppercase tracking-[0.5px] text-[#F5E6D3]">
                Share with Other Users
              </div>
              <p className="font-spectral text-xs text-[#BFA98A] mt-0.5">
                Grant specific users permission to include this question in their contests.
              </p>
            </div>

            <form onSubmit={handleAddCollaborator} className="flex gap-2">
              <input
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="User email or @handle..."
                className="h-9 flex-1 rounded-[4px] border border-[#462E22] bg-[#1D110B] px-3 font-spectral text-xs text-[#F5E6D3] placeholder:text-[#BFA98A]/50 focus:border-[#CA8A04] focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy || !identifier.trim()}
                className="h-9 inline-flex items-center gap-1.5 rounded-[4px] border border-[#DAA520] bg-[#CA8A04] px-3.5 font-cinzel text-xs font-bold uppercase text-[#110A07] hover:bg-[#B8780A] disabled:opacity-35 cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Add
              </button>
            </form>

            {(localQ.sharedWith ?? []).length === 0 ? (
              <div className="font-spectral text-xs text-[#BFA98A]/70 py-1">
                No individual collaborators added yet.
              </div>
            ) : (
              <div className="divide-y divide-[#462E22] rounded-[4px] border border-[#462E22] bg-[#160C08]">
                {(localQ.sharedWith ?? []).map((u) => (
                  <div
                    key={u.userId}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-spectral font-semibold text-[#F5E6D3]">
                        {u.name}
                      </span>{" "}
                      <span className="font-fira text-[11px] text-[#CA8A04]">
                        @{u.handle}
                      </span>
                      <div className="font-fira text-[11px] text-[#BFA98A] truncate">
                        {u.email}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          { action: "remove_collaborator", userId: u.userId },
                          `Removed @${u.handle}.`
                        )
                      }
                      className="rounded-[4px] border border-[#B91C1C]/60 bg-[#991B1B]/20 p-1.5 text-[#FCA5A5] hover:bg-[#991B1B]/40 cursor-pointer"
                      title="Revoke access"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {feedback && (
          <div
            className={`rounded-[4px] border px-3.5 py-2 font-spectral text-xs ${
              feedback.ok
                ? "border-[#22C55E]/40 bg-[#22C55E]/15 text-[#22C55E]"
                : "border-[#B91C1C] bg-[#991B1B]/25 text-[#F87171]"
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[4px] border border-[#462E22] bg-[#2A1810] px-4 py-2 font-cinzel text-xs font-semibold uppercase tracking-[0.5px] text-[#F5E6D3] hover:border-[#CA8A04] cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
