import crypto from "node:crypto";
import { cookies } from "next/headers";
import { connection, NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  createContestDirect,
  generateInviteToken,
  generateJoinCode,
  getSessionData,
  listContestsForPortal,
} from "@/lib/db";
import type { Contest, ContestVisibility, Round } from "@/lib/types";

export async function GET(request: NextRequest) {
  await connection();
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await getSessionData(token);
  const includeQuestions = request.nextUrl.searchParams.get("includeQuestions") === "1";

  const payload = await listContestsForPortal({
    user: session.user,
    enrolledContestIds: session.enrolledContestIds,
    includeQuestions,
  });

  return NextResponse.json({
    ...payload,
    serverNow: Date.now(),
  });
}

export async function POST(request: Request) {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = await getSessionData(token);

    if (!session.user) {
      return NextResponse.json(
        { error: "Please sign in to create a contest." },
        { status: 401 }
      );
    }

    const body = await request.json();
    const title = String(body.title ?? "").trim();
    const description = String(body.description ?? "").trim();
    const customJoinCode = String(body.joinCode ?? "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, "");

    if (!title) {
      return NextResponse.json({ error: "Contest title is required" }, { status: 400 });
    }

    const isAdmin = session.user.role === "moderator";
    const visibility: ContestVisibility = !isAdmin
      ? "private"
      : body.visibility === "private"
      ? "private"
      : "public";

    const contestId = `contest-${crypto.randomUUID().slice(0, 8)}`;
    const slugBase = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const now = new Date();
    const later = new Date(now.getTime() + 24 * 3600 * 1000);

    const initialRounds: Round[] = Array.isArray(body.rounds)
      ? body.rounds.map((r: Partial<Round>, idx: number) => {
          const rType = r.type === "coding" ? "coding" : "mcq";
          const qIds = Array.isArray(r.questionIds) ? r.questionIds.map(String) : [];
          return {
            id: `round-${crypto.randomUUID().slice(0, 8)}`,
            contestId,
            title: String(r.title || `Round ${idx + 1}`),
            description: String(r.description || ""),
            type: rType,
            order: idx + 1,
            startTime: r.startTime || now.toISOString(),
            endTime: r.endTime || later.toISOString(),
            durationMinutes: Number(r.durationMinutes) || 60,
            questionIds: qIds,
            ...(rType === "mcq"
              ? {
                  sections:
                    Array.isArray(r.sections) && r.sections.length > 0
                      ? r.sections
                      : [
                          {
                            id: `sec-${crypto.randomUUID().slice(0, 8)}`,
                            title: "Section A: General",
                            questionIds: qIds,
                          },
                        ],
                }
              : {}),
          };
        })
      : [];

    const contestDraft: Contest = {
      id: contestId,
      title,
      slug: slugBase || contestId,
      joinCode: customJoinCode || generateJoinCode(),
      inviteToken: generateInviteToken(),
      visibility,
      strictMode: Boolean(body.strictMode),
      description:
        description ||
        (visibility === "private"
          ? "Private invite-only technical assessment and coding arena."
          : "Multi-round competitive programming and assessment contest."),
      organizerId: session.user.id,
      organizerName: session.user.name,
      createdAt: now.toISOString(),
      rounds: initialRounds,
    };

    const created = await createContestDirect(contestDraft);
    return NextResponse.json({ contest: created }, { status: 201 });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create contest" },
      { status: 500 }
    );
  }
}
