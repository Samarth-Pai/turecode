import crypto from "node:crypto";
import { cookies } from "next/headers";
import { connection, NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { compileDslToStubs } from "@/lib/dsl";
import {
  deleteQuestionDirect,
  findCodingDuplicateTitleForUser,
  findUserByEmailOrHandle,
  getContestByIdLight,
  getQuestionById,
  getQuestionsByIds,
  getSessionData,
  listAccessibleQuestions,
  updateContestDirect,
  upsertQuestionsDirect,
} from "@/lib/db";
import {
  canEditQuestion,
  canManageContest,
  sanitizeQuestionForParticipant,
  type CodeStubBundle,
  type CodingQuestion,
  type CodingTestCase,
  type LanguageId,
  type MCQOption,
  type MCQQuestion,
  type Question,
} from "@/lib/types";

interface IncomingMcqPayload {
  id?: string;
  prompt?: string;
  options?: MCQOption[];
  correctOptionId?: string;
  points?: number;
  negativePoints?: number;
  difficulty?: "Easy" | "Medium" | "Hard";
  explanation?: string;
  sectionName?: string;
  tags?: string[];
  isGlobal?: boolean;
  allowModeratorAccess?: boolean;
}

export async function GET() {
  await connection();
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await getSessionData(token);

  if (!session.user) {
    return NextResponse.json(
      { error: "Authentication required", questions: [] },
      { status: 401 }
    );
  }

  const rawQuestions = await listAccessibleQuestions(session.user);
  const questions = rawQuestions.map((q) =>
    canEditQuestion(session.user, q) ? q : sanitizeQuestionForParticipant(q)
  );
  return NextResponse.json({ questions });
}

export async function POST(request: Request) {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = await getSessionData(token);

    if (!session.user) {
      return NextResponse.json(
        { error: "Please sign in to create or edit questions." },
        { status: 401 }
      );
    }

    const isAdmin = session.user.role === "moderator";
    const body = await request.json();
    const kind = body.kind === "coding" ? "coding" : "mcq";

    if (kind === "mcq") {
      const items: IncomingMcqPayload[] = Array.isArray(body.questions)
        ? body.questions
        : [body];

      if (items.length === 0) {
        return NextResponse.json(
          { error: "At least one MCQ question is required." },
          { status: 400 }
        );
      }

      const sectionId =
        typeof body.sectionId === "string" ? body.sectionId.trim() : "";
      const newSectionTitle =
        typeof body.newSectionTitle === "string" ? body.newSectionTitle.trim() : "";

      const existingIds = items
        .map((it) => (it.id ? String(it.id) : ""))
        .filter(Boolean);
      const existingList = await getQuestionsByIds(existingIds);
      const existingMap = new Map(existingList.map((q) => [q.id, q]));

      const normalizedMcqs: MCQQuestion[] = [];
      for (const item of items) {
        const prompt = String(item.prompt ?? "").trim();
        const options: MCQOption[] = Array.isArray(item.options) ? item.options : [];
        const correctOptionId = String(item.correctOptionId ?? "");

        if (!prompt || options.length < 2 || !correctOptionId) {
          return NextResponse.json(
            {
              error:
                "Each MCQ requires a prompt, at least 2 options, and correctOptionId.",
            },
            { status: 400 }
          );
        }

        const qId = item.id
          ? String(item.id)
          : `mcq-${crypto.randomUUID().slice(0, 8)}`;
        const prev = existingMap.get(qId);
        if (prev && !canEditQuestion(session.user, prev)) {
          return NextResponse.json(
            { error: "You do not have permission to edit this MCQ question." },
            { status: 403 }
          );
        }

        const isGlobal = isAdmin
          ? typeof item.isGlobal === "boolean"
            ? item.isGlobal
            : typeof body.isGlobal === "boolean"
            ? body.isGlobal
            : prev?.isGlobal ?? false
          : false;

        const allowModeratorAccess =
          typeof item.allowModeratorAccess === "boolean"
            ? item.allowModeratorAccess
            : typeof body.allowModeratorAccess === "boolean"
            ? body.allowModeratorAccess
            : prev?.allowModeratorAccess ?? false;

        normalizedMcqs.push({
          id: qId,
          kind: "mcq",
          ownerId: prev?.ownerId ?? session.user.id,
          ownerName: prev?.ownerName ?? session.user.name,
          isGlobal,
          allowModeratorAccess,
          sharedWith: prev?.sharedWith ?? [],
          sectionName:
            typeof item.sectionName === "string" && item.sectionName.trim()
              ? item.sectionName.trim()
              : newSectionTitle || undefined,
          prompt,
          options: options.map((o, idx) => ({
            id: String(o.id || String.fromCharCode(97 + idx)),
            text: String(o.text ?? "").trim(),
          })),
          correctOptionId,
          points: Number(item.points) || 25,
          negativePoints: Number(item.negativePoints) || 0,
          difficulty:
            item.difficulty === "Hard"
              ? "Hard"
              : item.difficulty === "Medium"
              ? "Medium"
              : "Easy",
          explanation:
            typeof item.explanation === "string" && item.explanation.trim()
              ? item.explanation.trim()
              : undefined,
          tags: Array.isArray(item.tags) ? item.tags.map(String) : ["General"],
        });
      }

      await upsertQuestionsDirect(normalizedMcqs);

      if (body.contestId && body.roundId) {
        const targetContest = await getContestByIdLight(String(body.contestId));
        if (targetContest && canManageContest(session.user, targetContest)) {
          await updateContestDirect(String(body.contestId), (contest) => {
            const round = contest.rounds.find((r) => r.id === body.roundId);
            if (!round || round.type !== "mcq") return;
            if (!round.sections) round.sections = [];

            let targetSection = sectionId
              ? round.sections.find((s) => s.id === sectionId)
              : undefined;

            if (!targetSection && newSectionTitle) {
              targetSection = {
                id: `sec-${crypto.randomUUID().slice(0, 8)}`,
                title: newSectionTitle,
                questionIds: [],
              };
              round.sections.push(targetSection);
            } else if (!targetSection && round.sections.length === 0) {
              targetSection = {
                id: `sec-${crypto.randomUUID().slice(0, 8)}`,
                title: "Section A: General",
                questionIds: [...round.questionIds],
              };
              round.sections.push(targetSection);
            } else if (!targetSection) {
              targetSection = round.sections[0];
            }

            for (const newMcq of normalizedMcqs) {
              if (!targetSection.questionIds.includes(newMcq.id)) {
                targetSection.questionIds.push(newMcq.id);
              }
              if (!round.questionIds.includes(newMcq.id)) {
                round.questionIds.push(newMcq.id);
              }
            }
          });
        }
      }

      return NextResponse.json(
        { question: normalizedMcqs[0], questions: normalizedMcqs },
        { status: 201 }
      );
    }

    // Coding question creation / update
    const title = String(body.title ?? "").trim();
    const description = String(body.description ?? "").trim();
    const useDslStubs = body.useDslStubs !== false;
    const dslSource = String(body.dslSource ?? "").trim();

    if (!title || !description) {
      return NextResponse.json(
        { error: "Coding question requires title and description" },
        { status: 400 }
      );
    }

    const existingCoding = body.id
      ? await getQuestionById(String(body.id))
      : null;

    if (existingCoding && !canEditQuestion(session.user, existingCoding)) {
      return NextResponse.json(
        { error: "You do not have permission to edit this coding question." },
        { status: 403 }
      );
    }

    if (!body.id) {
      const duplicate = await findCodingDuplicateTitleForUser(title, session.user);
      if (duplicate && duplicate.kind === "coding") {
        return NextResponse.json(
          {
            error: `A coding question titled "${duplicate.title}" already exists in your accessible Question Library. Edit the existing question instead.`,
          },
          { status: 409 }
        );
      }
    }

    let codeStubs: Record<LanguageId, CodeStubBundle>;
    if (useDslStubs) {
      if (!dslSource) {
        return NextResponse.json(
          { error: "DSL source is required when DSL Code Stubs are enabled" },
          { status: 400 }
        );
      }
      const compiled = compileDslToStubs(dslSource);
      if (!compiled.valid) {
        return NextResponse.json(
          { error: `DSL Compilation Error: ${compiled.errors.join("; ")}` },
          { status: 400 }
        );
      }
      codeStubs = body.codeStubs
        ? (body.codeStubs as Record<LanguageId, CodeStubBundle>)
        : compiled.stubs;
    } else {
      codeStubs = body.codeStubs as Record<LanguageId, CodeStubBundle>;
    }

    const rawTestCases: Partial<CodingTestCase>[] = Array.isArray(body.testCases)
      ? body.testCases
      : [];
    if (rawTestCases.length === 0) {
      return NextResponse.json(
        { error: "At least one test case is required" },
        { status: 400 }
      );
    }

    const testCases: CodingTestCase[] = rawTestCases.map((tc, idx) => ({
      id: tc.id ? String(tc.id) : `tc-${crypto.randomUUID().slice(0, 6)}-${idx + 1}`,
      input: String(tc.input ?? ""),
      expectedOutput: String(tc.expectedOutput ?? ""),
      isSample: Boolean(tc.isSample),
      points: Number(tc.points) || 25,
      explanation:
        typeof tc.explanation === "string" && tc.explanation.trim()
          ? tc.explanation.trim()
          : undefined,
    }));

    const totalPoints = testCases.reduce((sum, tc) => sum + tc.points, 0);

    const isGlobal = isAdmin
      ? typeof body.isGlobal === "boolean"
        ? body.isGlobal
        : existingCoding?.isGlobal ?? true
      : false;

    const allowModeratorAccess =
      typeof body.allowModeratorAccess === "boolean"
        ? body.allowModeratorAccess
        : existingCoding?.allowModeratorAccess ?? false;

    const newCoding: CodingQuestion = {
      id: body.id ? String(body.id) : `code-${crypto.randomUUID().slice(0, 8)}`,
      kind: "coding",
      ownerId: existingCoding?.ownerId ?? session.user.id,
      ownerName: existingCoding?.ownerName ?? session.user.name,
      isGlobal,
      allowModeratorAccess,
      sharedWith: existingCoding?.sharedWith ?? [],
      title,
      difficulty:
        body.difficulty === "Hard"
          ? "Hard"
          : body.difficulty === "Medium"
          ? "Medium"
          : "Easy",
      points: Number(body.points) || totalPoints,
      description,
      inputFormat: String(
        body.inputFormat ?? "Standard input as specified by the DSL schema."
      ),
      constraints: String(
        body.constraints ?? "Standard competitive programming limits."
      ),
      outputFormat: String(
        body.outputFormat ?? "Return the required value from the function stub."
      ),
      tags: Array.isArray(body.tags) ? body.tags.map(String) : ["Algorithms"],
      useDslStubs,
      dslSource,
      codeStubs,
      sampleSolutions:
        body.sampleSolutions ??
        (existingCoding?.kind === "coding"
          ? existingCoding.sampleSolutions
          : undefined),
      testCases,
    };

    await upsertQuestionsDirect([newCoding]);

    if (body.contestId && body.roundId) {
      const targetContest = await getContestByIdLight(String(body.contestId));
      if (targetContest && canManageContest(session.user, targetContest)) {
        await updateContestDirect(String(body.contestId), (contest) => {
          const round = contest.rounds.find((r) => r.id === body.roundId);
          if (
            round &&
            round.type === "coding" &&
            !round.questionIds.includes(newCoding.id)
          ) {
            round.questionIds.push(newCoding.id);
          }
        });
      }
    }

    return NextResponse.json({ question: newCoding }, { status: 201 });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save question" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = await getSessionData(token);

    if (!session.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const questionId = String(body.id ?? body.questionId ?? "").trim();
    if (!questionId) {
      return NextResponse.json({ error: "questionId is required" }, { status: 400 });
    }

    const existing = await getQuestionById(questionId);
    if (!existing) {
      return NextResponse.json({ error: "Question not found" }, { status: 404 });
    }

    const isOwner = existing.ownerId === session.user.id;
    const isAdmin = session.user.role === "moderator";

    if (!isOwner && !isAdmin) {
      return NextResponse.json(
        { error: "Only the question creator or admin can manage access settings." },
        { status: 403 }
      );
    }

    const sharedList = [...(existing.sharedWith ?? [])];
    const updated: Question = {
      ...existing,
      sharedWith: sharedList,
    };

    if (body.action === "toggle_global") {
      if (!isAdmin) {
        return NextResponse.json(
          { error: "Only website admins can publish to the Global Library." },
          { status: 403 }
        );
      }
      updated.isGlobal = Boolean(body.isGlobal);
    } else if (body.action === "toggle_moderator_access") {
      updated.allowModeratorAccess = Boolean(body.allowModeratorAccess);
    } else if (body.action === "add_collaborator") {
      const identifier = String(body.identifier ?? "").trim();
      if (!identifier) {
        return NextResponse.json(
          { error: "Enter a user's email address or @handle." },
          { status: 400 }
        );
      }
      const targetUser = await findUserByEmailOrHandle(identifier);
      if (!targetUser) {
        return NextResponse.json(
          { error: `No registered user found matching "${identifier}".` },
          { status: 404 }
        );
      }
      if (targetUser.id === updated.ownerId) {
        return NextResponse.json(
          { error: "That user is already the creator of this question." },
          { status: 400 }
        );
      }
      if (!sharedList.some((u) => u.userId === targetUser.id)) {
        sharedList.push({
          userId: targetUser.id,
          name: targetUser.name,
          handle: targetUser.handle,
          email: targetUser.email,
        });
      }
      updated.sharedWith = sharedList;
    } else if (body.action === "remove_collaborator") {
      const removeId = String(body.userId ?? "").trim();
      updated.sharedWith = sharedList.filter((u) => u.userId !== removeId);
    }

    await upsertQuestionsDirect([updated]);
    return NextResponse.json({ question: updated });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update question access" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = await getSessionData(token);

    if (!session.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let questionId = request.nextUrl.searchParams.get("id")?.trim() || "";
    if (!questionId) {
      const body = await request.json().catch(() => ({}));
      questionId = String(body.id ?? "").trim();
    }

    if (!questionId) {
      return NextResponse.json(
        { error: "Question id is required" },
        { status: 400 }
      );
    }

    const existing = await getQuestionById(questionId);
    if (!existing) {
      return NextResponse.json({ error: "Question not found" }, { status: 404 });
    }

    if (!canEditQuestion(session.user, existing)) {
      return NextResponse.json(
        { error: "You do not have permission to delete this question." },
        { status: 403 }
      );
    }

    await deleteQuestionDirect(questionId);
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete question" },
      { status: 500 }
    );
  }
}
