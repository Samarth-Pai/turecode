import crypto from "node:crypto";
import { cookies } from "next/headers";
import { connection, NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  deleteContestDirect,
  generateInviteToken,
  generateJoinCode,
  getContestByIdLight,
  getQuestionsByIds,
  getSessionData,
  updateContestDirect,
} from "@/lib/db";
import {
  canManageContest,
  sanitizeQuestionForLobby,
  type Question,
  type Round,
} from "@/lib/types";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ contestId: string }> }
) {
  await connection();
  const { contestId } = await context.params;
  const lightMode = request.nextUrl.searchParams.get("light") === "1";

  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const [session, contest] = await Promise.all([
    getSessionData(token),
    getContestByIdLight(contestId),
  ]);

  if (!contest) {
    return NextResponse.json({ error: "Contest not found" }, { status: 404 });
  }

  const canManage = canManageContest(session.user, contest);
  const isEnrolled =
    canManage ||
    (session.user
      ? session.enrolledContestIds.includes(contest.id) ||
        (contest.enrolledUserIds ?? []).includes(session.user.id)
      : false);

  if (contest.visibility === "private" && !isEnrolled && !canManage) {
    return NextResponse.json(
      {
        error:
          "This is a private contest. Open the host's invite link or enter the joining code to access it.",
      },
      { status: 403 }
    );
  }

  if (lightMode) {
    return NextResponse.json({
      contest: {
        ...contest,
        joinCode: canManage ? contest.joinCode : "",
        inviteToken: canManage ? contest.inviteToken : undefined,
        enrolledUserIds: canManage ? contest.enrolledUserIds : undefined,
      },
      canManage,
      isEnrolled,
      serverNow: Date.now(),
    });
  }

  const allQIds = contest.rounds.flatMap((r) => r.questionIds);
  const roundQuestions = await getQuestionsByIds(allQIds);
  const qMap = new Map<string, Question>(roundQuestions.map((q) => [q.id, q]));

  const populatedRounds = contest.rounds
    .slice()
    .sort((a, b) => a.order - b.order)
    .map((r) => ({
      ...r,
      questions: r.questionIds
        .map((id) => qMap.get(id))
        .filter((q): q is Question => Boolean(q))
        .map((q) => (canManage ? q : sanitizeQuestionForLobby(q))),
    }));

  return NextResponse.json({
    contest: {
      ...contest,
      joinCode: canManage ? contest.joinCode : "",
      inviteToken: canManage ? contest.inviteToken : undefined,
      enrolledUserIds: canManage ? contest.enrolledUserIds : undefined,
      rounds: populatedRounds,
    },
    canManage,
    isEnrolled,
    serverNow: Date.now(),
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ contestId: string }> }
) {
  try {
    const { contestId } = await context.params;
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const [session, existing] = await Promise.all([
      getSessionData(token),
      getContestByIdLight(contestId),
    ]);

    if (!existing) {
      return NextResponse.json({ error: "Contest not found" }, { status: 404 });
    }
    if (!canManageContest(session.user, existing)) {
      return NextResponse.json(
        { error: "You do not have permission to manage this contest." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const isAdmin = session.user?.role === "moderator";

    const updated = await updateContestDirect(contestId, (contest) => {
      if (typeof body.title === "string" && body.title.trim()) {
        contest.title = body.title.trim();
      }
      if (typeof body.description === "string") {
        contest.description = body.description.trim();
      }
      if (typeof body.strictMode === "boolean") {
        contest.strictMode = body.strictMode;
      }
      if (
        isAdmin &&
        (body.visibility === "public" || body.visibility === "private")
      ) {
        contest.visibility = body.visibility;
      }

      if (body.action === "regenerate_join_code") {
        contest.joinCode = generateJoinCode();
      } else if (body.action === "regenerate_invite_token") {
        contest.inviteToken = generateInviteToken();
      } else if (typeof body.joinCode === "string" && body.joinCode.trim()) {
        const cleaned = body.joinCode
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9-]/g, "");
        if (cleaned) {
          contest.joinCode = cleaned;
        }
      }

      if (body.action === "add_round") {
        const now = Date.now();
        const roundType = body.type === "coding" ? "coding" : "mcq";
        const nextOrder =
          contest.rounds.reduce((max, r) => Math.max(max, r.order), 0) + 1;

        const newRound: Round = {
          id: `round-${crypto.randomUUID().slice(0, 8)}`,
          contestId,
          title: String(
            body.roundTitle || `Round ${nextOrder}: ${roundType.toUpperCase()}`
          ),
          description: String(body.roundDescription || ""),
          type: roundType,
          order: nextOrder,
          startTime: body.startTime || new Date(now).toISOString(),
          endTime: body.endTime || new Date(now + 24 * 3600 * 1000).toISOString(),
          durationMinutes: Number(body.durationMinutes) || 60,
          questionIds: Array.isArray(body.questionIds) ? body.questionIds : [],
          ...(roundType === "mcq"
            ? {
                sections: [
                  {
                    id: `sec-${crypto.randomUUID().slice(0, 8)}`,
                    title: "Section A: General",
                    questionIds: Array.isArray(body.questionIds)
                      ? body.questionIds
                      : [],
                  },
                ],
              }
            : {}),
        };
        contest.rounds.push(newRound);
        return { contest, addedRound: newRound };
      }

      return { contest };
    });

    if (!updated) {
      return NextResponse.json({ error: "Contest not found" }, { status: 404 });
    }

    return NextResponse.json(updated);
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update contest" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ contestId: string }> }
) {
  const { contestId } = await context.params;
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const [session, existing] = await Promise.all([
    getSessionData(token),
    getContestByIdLight(contestId),
  ]);

  if (!existing) {
    return NextResponse.json({ error: "Contest not found" }, { status: 404 });
  }
  if (!canManageContest(session.user, existing)) {
    return NextResponse.json(
      { error: "You do not have permission to delete this contest." },
      { status: 403 }
    );
  }

  const removed = await deleteContestDirect(contestId);
  if (!removed) {
    return NextResponse.json({ error: "Contest not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
