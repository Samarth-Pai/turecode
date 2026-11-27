import { cookies } from "next/headers";
import { connection, NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  getContestByIdLight,
  getContestLeaderboardDirect,
  getProctoringViolations,
  getSessionData,
} from "@/lib/db";
import { canManageContest } from "@/lib/types";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ contestId: string }> }
) {
  await connection();
  const { contestId } = await context.params;
  const roundId = request.nextUrl.searchParams.get("roundId") || undefined;

  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const [session, lightContest] = await Promise.all([
    getSessionData(token),
    getContestByIdLight(contestId),
  ]);

  if (!lightContest) {
    return NextResponse.json({ error: "Contest not found" }, { status: 404 });
  }

  if (!canManageContest(session.user, lightContest)) {
    return NextResponse.json(
      { error: "Leaderboard is restricted to the contest organizer or admin." },
      { status: 403 }
    );
  }

  const [lb, violations] = await Promise.all([
    getContestLeaderboardDirect(contestId, roundId),
    getProctoringViolations(contestId),
  ]);

  if (!lb.contest) {
    return NextResponse.json({ error: "Contest not found" }, { status: 404 });
  }

  const violationMap = new Map(violations.map((v) => [v.userId, v]));

  return NextResponse.json({
    contestId: lb.contest.id,
    contestTitle: lb.contest.title,
    strictMode: lb.contest.strictMode,
    roundId: roundId ?? null,
    rounds: lb.contest.rounds,
    maxPossibleScore: lb.maxPossibleScore,
    leaderboard: lb.entries.map((e) => ({
      ...e,
      violations: violationMap.get(e.userId)?.count ?? 0,
      lastViolationReason: violationMap.get(e.userId)?.lastReason ?? "",
    })),
    mcqSubmissions: lb.mcqSubmissions,
    codingSubmissions: lb.codingSubmissions,
  });
}
