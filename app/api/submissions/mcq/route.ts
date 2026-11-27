import crypto from "node:crypto";
import { cookies } from "next/headers";
import { connection, NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  getContestByIdLight,
  getQuestionsByIds,
  getSessionData,
  getUserRoundAttemptsMap,
  listMcqSubmissionsDirect,
  saveMcqSubmissionsBatch,
} from "@/lib/db";
import { canManageContest, getRoundStatus, type MCQSubmission } from "@/lib/types";

export async function GET(request: NextRequest) {
  await connection();
  const contestId = request.nextUrl.searchParams.get("contestId");
  const roundId = request.nextUrl.searchParams.get("roundId");
  const requestedUserId = request.nextUrl.searchParams.get("userId");

  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;

  const [session, contest] = await Promise.all([
    getSessionData(token),
    contestId ? getContestByIdLight(contestId) : Promise.resolve(null),
  ]);

  if (!session.user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const canManage =
    session.user.role === "moderator" ||
    (Boolean(contest) && canManageContest(session.user, contest));

  // Non-managers may ONLY query their own MCQ responses
  const effectiveUserId = canManage ? requestedUserId : session.user.id;

  const submissions = await listMcqSubmissionsDirect({
    contestId,
    roundId,
    userId: effectiveUserId,
  });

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
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = await getSessionData(token);

    if (!session.user) {
      return NextResponse.json(
        { error: "Please sign in before submitting responses." },
        { status: 401 }
      );
    }

    const userId = session.user.id;
    const body = await request.json();
    const contestId = String(body.contestId ?? "");
    const roundId = String(body.roundId ?? "");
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

    if (!contestId || !roundId || answers.length === 0) {
      return NextResponse.json(
        { error: "contestId, roundId, and answers are required" },
        { status: 400 }
      );
    }

    const contest = await getContestByIdLight(contestId);
    if (!contest) {
      return NextResponse.json({ error: "Contest not found" }, { status: 404 });
    }

    const round = contest.rounds.find((r) => r.id === roundId);
    if (!round) {
      return NextResponse.json({ error: "Round not found" }, { status: 404 });
    }

    const canManage =
      session.user.role === "moderator" || canManageContest(session.user, contest);

    const isEnrolled =
      canManage ||
      session.enrolledContestIds.includes(contest.id) ||
      (contest.enrolledUserIds ?? []).includes(userId);

    if (!isEnrolled) {
      return NextResponse.json(
        { error: "Please join this contest before submitting MCQ responses." },
        { status: 403 }
      );
    }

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

    const roundQSet = new Set(round.questionIds);
    const validAnswers = canManage
      ? answers
      : answers.filter((a) => roundQSet.has(String(a.questionId)));

    if (validAnswers.length === 0) {
      return NextResponse.json(
        { error: "No valid round questions in submission." },
        { status: 400 }
      );
    }

    const answerQIds = validAnswers.map((a) => a.questionId);
    const [loadedQuestions, attemptMap] = await Promise.all([
      getQuestionsByIds(answerQIds),
      getUserRoundAttemptsMap({ contestId, roundId, userId }),
    ]);

    const qMap = new Map(loadedQuestions.map((q) => [q.id, q]));
    const nowIso = new Date(nowMs).toISOString();
    const fallbackStartMs = Number.isNaN(roundStartMs) ? nowMs : roundStartMs;

    const toSave: MCQSubmission[] = [];
    for (const ans of validAnswers) {
      const q = qMap.get(ans.questionId);
      if (!q || q.kind !== "mcq") continue;

      const isCorrect = q.correctOptionId === ans.selectedOptionId;
      const score = isCorrect ? q.points : -Math.abs(q.negativePoints);

      let solveSec =
        typeof ans.timeTakenSeconds === "number" && ans.timeTakenSeconds > 0
          ? Math.round(ans.timeTakenSeconds)
          : 0;

      if (solveSec <= 0) {
        const startedIso = attemptMap.get(ans.questionId);
        const startMs = startedIso ? new Date(startedIso).getTime() : fallbackStartMs;
        solveSec = Math.max(1, Math.round((nowMs - startMs) / 1000));
      }

      toSave.push({
        id: `msub-${crypto.randomUUID().slice(0, 8)}`,
        contestId,
        roundId,
        questionId: ans.questionId,
        userId,
        selectedOptionId: ans.selectedOptionId,
        isCorrect,
        score,
        timeTakenSeconds: solveSec,
        submittedAt: nowIso,
      });
    }

    await saveMcqSubmissionsBatch({
      contestId,
      roundId,
      userId,
      submissions: toSave,
    });

    if (!canManage) {
      return NextResponse.json({
        savedCount: toSave.length,
        submitted: true,
        submissions: toSave.map((s) => ({
          id: s.id,
          contestId: s.contestId,
          roundId: s.roundId,
          questionId: s.questionId,
          userId: s.userId,
          selectedOptionId: s.selectedOptionId,
          submittedAt: s.submittedAt,
        })),
      });
    }

    const totalScore = toSave.reduce((acc, s) => acc + s.score, 0);
    return NextResponse.json({
      savedCount: toSave.length,
      totalScore,
      submissions: toSave,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to submit MCQ answers" },
      { status: 500 }
    );
  }
}
