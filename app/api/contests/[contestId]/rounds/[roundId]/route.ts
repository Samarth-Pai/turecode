import crypto from "node:crypto";
import { cookies } from "next/headers";
import { connection, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  getContestByIdLight,
  getQuestionById,
  getQuestionsByIds,
  getSessionData,
  updateContestDirect,
} from "@/lib/db";
import {
  canAccessQuestion,
  canManageContest,
  getRoundStatus,
  sanitizeQuestionForParticipant,
  type Question,
  type Round,
} from "@/lib/types";

function syncQuestionIdsWithSections(round: Round) {
  if (round.type !== "mcq" || !round.sections) return;
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const sec of round.sections) {
    sec.questionIds = sec.questionIds.filter((id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      ordered.push(id);
      return true;
    });
  }
  round.questionIds = ordered;
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ contestId: string; roundId: string }> }
) {
  await connection();
  const { contestId, roundId } = await context.params;
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;

  const [session, contest] = await Promise.all([
    getSessionData(token),
    getContestByIdLight(contestId),
  ]);

  if (!contest) {
    return NextResponse.json({ error: "Contest not found" }, { status: 404 });
  }

  const round = contest.rounds.find((r) => r.id === roundId);
  if (!round) {
    return NextResponse.json({ error: "Round not found" }, { status: 404 });
  }

  const canManage = canManageContest(session.user, contest);
  const isEnrolled =
    canManage ||
    (session.user
      ? session.enrolledContestIds.includes(contest.id) ||
        (contest.enrolledUserIds ?? []).includes(session.user.id)
      : false);
  const scheduleStatus = getRoundStatus(round);

  const mayViewRoundQuestions =
    canManage || (Boolean(session.user) && isEnrolled && scheduleStatus !== "UPCOMING");

  let questions: Question[] = [];
  if (mayViewRoundQuestions && round.questionIds.length > 0) {
    const loadedQuestions = await getQuestionsByIds(round.questionIds);
    const qMap = new Map<string, Question>(loadedQuestions.map((q) => [q.id, q]));
    questions = round.questionIds
      .map((id) => qMap.get(id))
      .filter((q): q is Question => Boolean(q))
      .map((q) => (canManage ? q : sanitizeQuestionForParticipant(q)));
  }

  return NextResponse.json({
    contest: {
      id: contest.id,
      title: contest.title,
      organizerId: contest.organizerId,
      organizerName: contest.organizerName,
      strictMode: Boolean(contest.strictMode),
    },
    canManage,
    round,
    scheduleStatus,
    serverNow: Date.now(),
    questions,
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ contestId: string; roundId: string }> }
) {
  try {
    const { contestId, roundId } = await context.params;
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const [session, existingContest] = await Promise.all([
      getSessionData(token),
      getContestByIdLight(contestId),
    ]);

    if (!existingContest) {
      return NextResponse.json({ error: "Contest not found" }, { status: 404 });
    }
    if (!canManageContest(session.user, existingContest)) {
      return NextResponse.json(
        { error: "You do not have permission to edit rounds in this contest." },
        { status: 403 }
      );
    }

    const body = await request.json();

    let questionToAdd: Question | null = null;
    if (body.action === "add_question" && typeof body.questionId === "string") {
      questionToAdd = await getQuestionById(body.questionId);
      if (!questionToAdd) {
        return NextResponse.json(
          { error: "Question not found in library" },
          { status: 404 }
        );
      }
      if (!canAccessQuestion(session.user, questionToAdd)) {
        return NextResponse.json(
          { error: "You do not have access to use this question." },
          { status: 403 }
        );
      }
    }

    const result = await updateContestDirect(contestId, (contest) => {
      const round = contest.rounds.find((r) => r.id === roundId);
      if (!round) return { error: "Round not found", status: 404 as const };

      if (typeof body.title === "string" && body.title.trim()) {
        round.title = body.title.trim();
      }
      if (typeof body.description === "string") {
        round.description = body.description.trim();
      }
      if (typeof body.durationMinutes === "number" && body.durationMinutes > 0) {
        round.durationMinutes = body.durationMinutes;
      }

      if (body.startTime) {
        round.startTime = new Date(body.startTime).toISOString();
      }
      if (body.endTime) {
        round.endTime = new Date(body.endTime).toISOString();
      }

      if (body.schedulePreset === "start_now") {
        const now = Date.now();
        round.startTime = new Date(now - 60 * 1000).toISOString();
        round.endTime = new Date(now + 24 * 3600 * 1000).toISOString();
      } else if (body.schedulePreset === "upcoming_tomorrow") {
        const now = Date.now();
        round.startTime = new Date(now + 24 * 3600 * 1000).toISOString();
        round.endTime = new Date(now + 48 * 3600 * 1000).toISOString();
      } else if (body.schedulePreset === "end_now") {
        const now = Date.now();
        if (new Date(round.startTime).getTime() > now - 3600 * 1000) {
          round.startTime = new Date(now - 2 * 3600 * 1000).toISOString();
        }
        round.endTime = new Date(now - 60 * 1000).toISOString();
      }

      if (body.action === "add_section") {
        const secTitle = String(body.sectionTitle ?? "").trim();
        if (!secTitle) {
          return { error: "Section title is required.", status: 400 as const };
        }
        if (!round.sections) {
          round.sections = [];
          if (round.questionIds.length > 0) {
            round.sections.push({
              id: `sec-${crypto.randomUUID().slice(0, 8)}`,
              title: "Section A: Existing Questions",
              questionIds: [...round.questionIds],
            });
          }
        }
        round.sections.push({
          id: `sec-${crypto.randomUUID().slice(0, 8)}`,
          title: secTitle,
          description:
            typeof body.sectionDescription === "string"
              ? body.sectionDescription.trim()
              : undefined,
          questionIds: [],
        });
        syncQuestionIdsWithSections(round);
      } else if (body.action === "rename_section" && typeof body.sectionId === "string") {
        const sec = round.sections?.find((s) => s.id === body.sectionId);
        if (sec && typeof body.sectionTitle === "string" && body.sectionTitle.trim()) {
          sec.title = body.sectionTitle.trim();
        }
      } else if (body.action === "delete_section" && typeof body.sectionId === "string") {
        const sec = round.sections?.find((s) => s.id === body.sectionId);
        if (sec && round.sections) {
          const removedSet = new Set(sec.questionIds);
          round.sections = round.sections.filter((s) => s.id !== body.sectionId);
          round.questionIds = round.questionIds.filter((id) => !removedSet.has(id));
          syncQuestionIdsWithSections(round);
        }
      } else if (body.action === "add_question" && questionToAdd) {
        if (questionToAdd.kind !== round.type) {
          return {
            error: `Cannot add a ${questionToAdd.kind.toUpperCase()} question to a ${round.type.toUpperCase()} round`,
            status: 400 as const,
          };
        }
        if (round.type === "mcq") {
          if (!round.sections || round.sections.length === 0) {
            round.sections = [
              {
                id: `sec-${crypto.randomUUID().slice(0, 8)}`,
                title: "Section A: General",
                questionIds: [...round.questionIds],
              },
            ];
          }
          const targetSection =
            (typeof body.sectionId === "string" &&
              round.sections.find((s) => s.id === body.sectionId)) ||
            round.sections[0];
          if (targetSection && !targetSection.questionIds.includes(questionToAdd.id)) {
            targetSection.questionIds.push(questionToAdd.id);
          }
        }
        if (!round.questionIds.includes(questionToAdd.id)) {
          round.questionIds.push(questionToAdd.id);
        }
        syncQuestionIdsWithSections(round);
      } else if (body.action === "remove_question" && typeof body.questionId === "string") {
        round.questionIds = round.questionIds.filter((id) => id !== body.questionId);
        if (round.sections) {
          for (const sec of round.sections) {
            sec.questionIds = sec.questionIds.filter((id) => id !== body.questionId);
          }
        }
      } else if (body.action === "reorder_questions" && Array.isArray(body.questionIds)) {
        round.questionIds = body.questionIds.filter(
          (id: unknown): id is string => typeof id === "string"
        );
      }

      return { round, scheduleStatus: getRoundStatus(round), status: 200 as const };
    });

    if (!result) {
      return NextResponse.json({ error: "Contest not found" }, { status: 404 });
    }
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      round: result.round,
      scheduleStatus: result.scheduleStatus,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update round" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ contestId: string; roundId: string }> }
) {
  const { contestId, roundId } = await context.params;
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
      { error: "You do not have permission to delete rounds in this contest." },
      { status: 403 }
    );
  }

  const deleted = await updateContestDirect(contestId, (contest) => {
    const before = contest.rounds.length;
    contest.rounds = contest.rounds.filter((r) => r.id !== roundId);
    return contest.rounds.length < before;
  });

  if (!deleted) {
    return NextResponse.json({ error: "Contest or round not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
