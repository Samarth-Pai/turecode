import crypto from "node:crypto";
import { cookies } from "next/headers";
import { connection, NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  getContestByIdLight,
  getQuestionsByIds,
  getSessionData,
  getUserByIdLight,
  getUserRoundAttemptsMap,
  listMcqSubmissionsDirect,
  saveMcqSubmissionsBatch,
} from "@/lib/db";
import { canManageContest, getRoundStatus, type MCQSubmission } from "@/lib/types";

export async function GET(request: NextRequest) {
  await connection();
  const contestId = request.nextUrl.searchParams.get("contestId");
  const roundId = request.nextUrl.searchParams.get("roundId");
  const userId = request.nextUrl.searchParams.get("userId");

  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;

  const [session, contest, submissions] = await Promise.all([
    getSessionData(token),
    contestId ? getContestByIdLight(contestId) : Promise.resolve(null),
    listMcqSubmissionsDirect({ contestId, roundId, userId }),
  ]);

  const canManage =
    session.user?.role === "moderator" || canManageContest(session.user, contest);

  const sanitized = submissions.map((s) =>
    canManage
      ? s
      : {
          id: s.id,
          contestId: s.contestId,
          roundId: s.roundId,
          questionId: s.questionId,
          userId: s.userId,
          selectedOptionId: s.selectedOptionId,
          submittedAt: s.submittedAt,
        }
  );

  return NextResponse.json({ submissions: sanitized });
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const contestId = String(body.contestId ?? "");
    const roundId = String(body.roundId ?? "");
    const userId = String(body.userId ?? "");
    const answers: {
      questionId: string;
      selectedOptionId: string;
      timeTakenSeconds?: number;
    }[] = Array.isArray(body.answers)
      ? body.answers
      : body.questionId && body.selectedOptionId
      ? [
          {
            questionId: String(body.questionId),
            selectedOptionId: String(body.selectedOptionId),
            timeTakenSeconds:
              typeof body.timeTakenSeconds === "number"
                ? body.timeTakenSeconds
                : undefined,
          },
        ]
      : [];

    if (!contestId || !roundId || !userId || answers.length === 0) {
      return NextResponse.json(
        { error: "contestId, roundId, userId, and answers are required" },
        { status: 400 }
      );
    }

    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;

    const [session, contest, user] = await Promise.all([
      getSessionData(token),
      getContestByIdLight(contestId),
      getUserByIdLight(userId),
    ]);

    if (!contest) {
      return NextResponse.json({ error: "Contest not found" }, { status: 404 });
    }

    const round = contest.rounds.find((r) => r.id === roundId);
    if (!round) {
      return NextResponse.json({ error: "Round not found" }, { status: 404 });
    }

    const canManage =
      user?.role === "moderator" ||
      canManageContest(session.user, contest) ||
      Boolean(body.moderatorOverride);

    const nowMs = Date.now();
    const roundStartMs = new Date(round.startTime).getTime();
    const roundEndMs = new Date(round.endTime).getTime();
    const isAutoSubmitGrace =
      Boolean(body.autoSubmit) &&
      nowMs >= roundStartMs &&
      nowMs <= roundEndMs + 60_000;
    const scheduleStatus = getRoundStatus(round, nowMs);

    if (scheduleStatus !== "ACTIVE" && !canManage && !isAutoSubmitGrace) {
      return NextResponse.json(
        {
          error: `Round is ${scheduleStatus}. Submissions are only accepted while ACTIVE.`,
        },
        { status: 403 }
      );
    }

    const answerQIds = answers
      .map((a) => a.questionId)
      .filter((id) => round.questionIds.includes(id));

    const [questions, attemptsMap] = await Promise.all([
      getQuestionsByIds(answerQIds),
      getUserRoundAttemptsMap({ contestId, roundId, userId }),
    ]);

    const qMap = new Map(questions.map((q) => [q.id, q]));
    const nowIso = new Date(nowMs).toISOString();
    const recorded: MCQSubmission[] = [];

    for (const ans of answers) {
      if (!round.questionIds.includes(ans.questionId)) continue;
      const q = qMap.get(ans.questionId);
      if (!q || q.kind !== "mcq") continue;

      const isCorrect = q.correctOptionId === ans.selectedOptionId;
      const score = isCorrect ? q.points : -q.negativePoints;

      let solveSeconds =
        typeof ans.timeTakenSeconds === "number" && ans.timeTakenSeconds > 0
          ? Math.round(ans.timeTakenSeconds)
          : 0;

      if (solveSeconds <= 0) {
        const startedAt = attemptsMap.get(ans.questionId);
        const startMs = startedAt ? startedAt.getTime() : roundStartMs;
        solveSeconds = Number.isNaN(startMs)
          ? 1
          : Math.max(1, Math.round((nowMs - startMs) / 1000));
      }

      recorded.push({
        id: `sub-mcq-${crypto.randomUUID().slice(0, 8)}`,
        contestId,
        roundId,
        questionId: ans.questionId,
        userId,
        selectedOptionId: ans.selectedOptionId,
        isCorrect,
        score,
        timeTakenSeconds: solveSeconds,
        submittedAt: nowIso,
      });
    }

    await saveMcqSubmissionsBatch({
      contestId,
      roundId,
      userId,
      submissions: recorded,
    });

    if (!canManage) {
      return NextResponse.json({
        submitted: true,
        answeredCount: recorded.length,
        recorded: recorded.map((s) => ({
          id: s.id,
          questionId: s.questionId,
          selectedOptionId: s.selectedOptionId,
          submittedAt: s.submittedAt,
        })),
      });
    }

    return NextResponse.json({
      submitted: true,
      recorded,
      totalRoundScore: recorded.reduce((acc, s) => acc + s.score, 0),
      correctCount: recorded.filter((s) => s.isCorrect).length,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to submit MCQ answers" },
      { status: 500 }
    );
  }
}
