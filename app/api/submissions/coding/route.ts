import crypto from "node:crypto";
import { cookies } from "next/headers";
import { connection, NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  computeSolveTimeSeconds,
  getContestByIdLight,
  getQuestionById,
  getSessionData,
  insertCodingSubmissionDirect,
  listCodingSubmissionsDirect,
} from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { sandboxExecutor } from "@/lib/sandbox";
import {
  canManageContest,
  getRoundStatus,
  stitchCodeStub,
  type CodingSubmission,
  type CodingTestCaseResult,
  type LanguageId,
} from "@/lib/types";

const ALLOWED_LANGUAGES = new Set<LanguageId>(["c", "cpp", "java", "python"]);
const MAX_SOURCE_BYTES = 128 * 1024;
const MAX_CUSTOM_INPUT_BYTES = 256 * 1024;

function redactHiddenTestCases(results: CodingTestCaseResult[]): CodingTestCaseResult[] {
  return results.map((tc) =>
    tc.isSample
      ? tc
      : {
          testCaseId: tc.testCaseId,
          isSample: false,
          passed: tc.passed,
          status: tc.status,
          executionTimeMs: tc.executionTimeMs,
        }
  );
}

export async function GET(request: NextRequest) {
  await connection();
  const contestId = request.nextUrl.searchParams.get("contestId");
  const roundId = request.nextUrl.searchParams.get("roundId");
  const questionId = request.nextUrl.searchParams.get("questionId");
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

  // Non-managers may ONLY query their own coding submissions
  const effectiveUserId = canManage ? requestedUserId : session.user.id;

  const rawSubmissions = await listCodingSubmissionsDirect({
    contestId,
    roundId,
    questionId,
    userId: effectiveUserId,
  });

  const submissions = rawSubmissions.map((s) =>
    canManage
      ? {
          ...s,
          testCaseResults: s.testCaseResults ?? [],
        }
      : {
          id: s.id,
          contestId: s.contestId,
          roundId: s.roundId,
          questionId: s.questionId,
          userId: s.userId,
          language: s.language,
          sourceCode: s.sourceCode,
          status: s.status,
          passedCount: s.passedCount,
          totalCount: s.totalCount,
          executionTimeMs: s.executionTimeMs,
          compileError: s.compileError,
          testCaseResults: redactHiddenTestCases(s.testCaseResults ?? []),
          submittedAt: s.submittedAt,
        }
  );

  return NextResponse.json({ submissions });
}

export async function POST(request: Request) {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = await getSessionData(token);

    if (!session.user) {
      return NextResponse.json(
        { error: "Please sign in before running or submitting code." },
        { status: 401 }
      );
    }

    const userId = session.user.id;
    const rl = checkRateLimit(`coding_exec:${userId}`, 30, 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Rate limit reached. Please wait ${rl.retryAfterSec}s before running again.` },
        { status: 429 }
      );
    }

    const body = await request.json();
    const contestId = String(body.contestId ?? "");
    const roundId = String(body.roundId ?? "");
    const questionId = String(body.questionId ?? "");
    const language = String(body.language ?? "").toLowerCase().trim() as LanguageId;
    const sourceCode = String(body.sourceCode ?? "");
    const mode = body.mode === "run" ? "run" : "submit";
    const useCustomInput = Boolean(body.useCustomInput);
    const customInput = typeof body.customInput === "string" ? body.customInput : "";

    if (!ALLOWED_LANGUAGES.has(language)) {
      return NextResponse.json(
        { error: "Only c, cpp, java, and python are supported in the Rootless Code Sandbox." },
        { status: 400 }
      );
    }

    if (!contestId || !roundId || !questionId) {
      return NextResponse.json(
        { error: "contestId, roundId, and questionId are required." },
        { status: 400 }
      );
    }

    if (sourceCode.length > MAX_SOURCE_BYTES) {
      return NextResponse.json(
        { error: "Source code exceeds maximum size limit (128 KB)." },
        { status: 400 }
      );
    }

    if (customInput.length > MAX_CUSTOM_INPUT_BYTES) {
      return NextResponse.json(
        { error: "Custom input exceeds maximum size limit (256 KB)." },
        { status: 400 }
      );
    }

    const [contest, question] = await Promise.all([
      getContestByIdLight(contestId),
      getQuestionById(questionId),
    ]);

    const round = contest?.rounds.find((r) => r.id === roundId);

    if (!contest || !round || !question || question.kind !== "coding") {
      return NextResponse.json(
        { error: "Contest, round, or coding question not found." },
        { status: 404 }
      );
    }

    const canManage =
      session.user.role === "moderator" || canManageContest(session.user, contest);

    const isEnrolled =
      canManage ||
      session.enrolledContestIds.includes(contest.id) ||
      (contest.enrolledUserIds ?? []).includes(userId);

    if (!isEnrolled) {
      return NextResponse.json(
        { error: "Please join this contest before running or submitting code." },
        { status: 403 }
      );
    }

    if (!canManage && !round.questionIds.includes(question.id)) {
      return NextResponse.json(
        { error: "Question does not belong to this round." },
        { status: 403 }
      );
    }

    const scheduleStatus = getRoundStatus(round);
    if (scheduleStatus !== "ACTIVE" && !canManage) {
      return NextResponse.json(
        {
          error: `Round is ${scheduleStatus}. Code execution and submissions are only accepted while the round schedule is ACTIVE.`,
        },
        { status: 403 }
      );
    }

    const stub = question.codeStubs[language];
    const fullSourceCode =
      question.useDslStubs && stub
        ? stitchCodeStub(stub, sourceCode)
        : sourceCode;

    if (mode === "run") {
      if (useCustomInput) {
        const res = await sandboxExecutor.runCode(language, fullSourceCode, customInput);
        return NextResponse.json({
          mode: "run",
          customRun: true,
          status:
            res.status === "success"
              ? "Executed"
              : res.timed_out
              ? "Time Limit Exceeded"
              : "Runtime / Compile Error",
          output: res.output,
          error: res.error,
          executionTimeMs: res.execution_time_ms,
          runId: res.run_id,
        });
      }

      const sampleCases = question.testCases.filter((tc) => tc.isSample);
      const evalRes = await sandboxExecutor.evaluateSubmission(
        language,
        fullSourceCode,
        sampleCases.length > 0 ? sampleCases : question.testCases.slice(0, 1)
      );

      return NextResponse.json({
        mode: "run",
        customRun: false,
        status: evalRes.status,
        passedCount: evalRes.passedCount,
        totalCount: evalRes.totalCount,
        executionTimeMs: evalRes.executionTimeMs,
        runId: evalRes.runId,
        compileError: evalRes.compileError,
        testCaseResults: redactHiddenTestCases(evalRes.testCaseResults),
      });
    }

    // Official submission against all test cases
    const evalRes = await sandboxExecutor.evaluateSubmission(
      language,
      fullSourceCode,
      question.testCases
    );

    const submittedAt = new Date().toISOString();

    const solveTimeSec = await computeSolveTimeSeconds({
      contestId,
      roundId,
      questionId,
      userId,
      roundStartTimeIso: round.startTime,
    });

    const submissionRecord: CodingSubmission = {
      id: `csub-${crypto.randomUUID().slice(0, 8)}`,
      contestId,
      roundId,
      questionId,
      userId,
      language,
      sourceCode,
      fullSourceCode,
      status: evalRes.status,
      score: evalRes.score,
      maxScore: evalRes.maxScore,
      passedCount: evalRes.passedCount,
      totalCount: evalRes.totalCount,
      executionTimeMs: evalRes.executionTimeMs,
      timeTakenSeconds: solveTimeSec,
      runId: evalRes.runId,
      compileError: evalRes.compileError,
      testCaseResults: evalRes.testCaseResults,
      submittedAt,
    };

    await insertCodingSubmissionDirect(submissionRecord);

    return NextResponse.json({
      mode: "submit",
      submission: canManage
        ? submissionRecord
        : {
            id: submissionRecord.id,
            contestId: submissionRecord.contestId,
            roundId: submissionRecord.roundId,
            questionId: submissionRecord.questionId,
            userId: submissionRecord.userId,
            language: submissionRecord.language,
            sourceCode: submissionRecord.sourceCode,
            status: submissionRecord.status,
            passedCount: submissionRecord.passedCount,
            totalCount: submissionRecord.totalCount,
            executionTimeMs: submissionRecord.executionTimeMs,
            compileError: submissionRecord.compileError,
            testCaseResults: redactHiddenTestCases(submissionRecord.testCaseResults),
            submittedAt: submissionRecord.submittedAt,
          },
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to evaluate submission" },
      { status: 500 }
    );
  }
}
