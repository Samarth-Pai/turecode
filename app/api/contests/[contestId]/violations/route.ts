import { cookies } from "next/headers";
import { connection, NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  getContestByIdLight,
  getProctoringViolations,
  getSessionData,
  recordProctoringViolation,
  resetProctoringViolation,
} from "@/lib/db";
import { canManageContest, getRoundStatus } from "@/lib/types";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ contestId: string }> }
) {
  await connection();
  const { contestId } = await context.params;
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const [session, contest] = await Promise.all([
    getSessionData(token),
    getContestByIdLight(contestId),
  ]);

  const canManage = canManageContest(session.user, contest);
  const userIdParam = request.nextUrl.searchParams.get("userId");
  const targetUserId = canManage
    ? userIdParam || undefined
    : session.user?.id || userIdParam || undefined;

  if (!targetUserId && !canManage) {
    return NextResponse.json({ violations: [] });
  }

  const violations = await getProctoringViolations(contestId, targetUserId);
  return NextResponse.json({ violations });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ contestId: string }> }
) {
  try {
    const { contestId } = await context.params;
    const body = await request.json();
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const [session, contest] = await Promise.all([
      getSessionData(token),
      getContestByIdLight(contestId),
    ]);

    const userId = session.user?.id || String(body.userId ?? "");
    const reason = String(body.reason ?? "Exited fullscreen or switched tab");

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Only count violations while at least one round in this contest is currently ongoing (ACTIVE)
    const hasOngoingRound = Boolean(
      contest?.rounds.some((r) => getRoundStatus(r) === "ACTIVE")
    );

    if (!hasOngoingRound) {
      const existing = await getProctoringViolations(contestId, userId);
      return NextResponse.json({
        ignored: true,
        count: existing[0]?.count ?? 0,
      });
    }

    const res = await recordProctoringViolation(contestId, userId, reason);
    return NextResponse.json(res);
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to record violation" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ contestId: string }> }
) {
  try {
    const { contestId } = await context.params;
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const [session, contest] = await Promise.all([
      getSessionData(token),
      getContestByIdLight(contestId),
    ]);

    if (!contest || !canManageContest(session.user, contest)) {
      return NextResponse.json(
        { error: "Only the contest organizer or admin can reset proctoring limits." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const userId = String(body.userId ?? "");
    if (!userId) {
      return NextResponse.json({ error: "userId is required." }, { status: 400 });
    }

    const res = await resetProctoringViolation(contestId, userId);
    return NextResponse.json({ ok: true, ...res });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to reset penalty limit" },
      { status: 500 }
    );
  }
}
