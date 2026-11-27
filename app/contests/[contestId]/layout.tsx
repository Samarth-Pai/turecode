"use client";

import { useParams, usePathname } from "next/navigation";
import React, { Suspense, useEffect, useState } from "react";
import { StrictModeGuard } from "@/components/StrictModeGuard";
import { useUser } from "@/components/UserContext";
import { recordServerTime, useSyncedNow } from "@/lib/server-clock";
import { canManageContest, getRoundStatus, type Contest } from "@/lib/types";

function ContestProctoringLayoutInner({
  children,
}: {
  children: React.ReactNode;
}) {
  const params = useParams<{ contestId: string }>();
  const pathname = usePathname();
  const contestId = params.contestId;
  const { currentUser, enrolledContestIds } = useUser();

  const [contest, setContest] = useState<Contest | null>(null);
  const [serverEnrolled, setServerEnrolled] = useState(false);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const nowMs = useSyncedNow(clockOffsetMs);

  useEffect(() => {
    if (!contestId) return;
    let active = true;

    const load = () => {
      fetch(`/api/contests/${encodeURIComponent(contestId)}?light=1`, {
        cache: "no-store",
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!active || !data?.contest) return;
          if (typeof data.serverNow === "number") {
            setClockOffsetMs(recordServerTime(data.serverNow));
          }
          setContest(data.contest);
          setServerEnrolled(Boolean(data.isEnrolled));
        })
        .catch(() => undefined);
    };

    load();
    const pollTimer = setInterval(load, 12000);

    return () => {
      active = false;
      clearInterval(pollTimer);
    };
  }, [contestId, pathname, currentUser?.id]);

  const canManage = canManageContest(currentUser, contest);
  const isEnrolled =
    canManage ||
    serverEnrolled ||
    (contestId ? enrolledContestIds.includes(contestId) : false) ||
    Boolean(currentUser && contest?.enrolledUserIds?.includes(currentUser.id));

  const ongoingRounds = (contest?.rounds ?? []).filter(
    (r) => getRoundStatus(r, nowMs) === "ACTIVE"
  );
  const hasOngoingRound = Boolean(contest?.strictMode) && ongoingRounds.length > 0;

  return (
    <StrictModeGuard
      contestId={contestId}
      contestTitle={contest?.title || "Contest"}
      hasOngoingRound={hasOngoingRound}
      ongoingRoundTitles={ongoingRounds.map((r) => r.title)}
      isModerator={canManage}
      isEnrolled={isEnrolled}
      userId={currentUser?.id}
    >
      {children}
    </StrictModeGuard>
  );
}

export default function ContestProctoringLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={<div className="flex-1 flex flex-col">{children}</div>}>
      <ContestProctoringLayoutInner>{children}</ContestProctoringLayoutInner>
    </Suspense>
  );
}
