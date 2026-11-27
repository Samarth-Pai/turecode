import { cookies } from "next/headers";
import { connection, NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  enrollUserByInviteToken,
  getContestByInviteToken,
  getSessionData,
} from "@/lib/db";
import { canManageContest } from "@/lib/types";

export async function GET(request: NextRequest) {
  await connection();
  const inviteToken = request.nextUrl.searchParams.get("token")?.trim() || "";
  if (!inviteToken) {
    return NextResponse.json({ error: "Invite token is required" }, { status: 400 });
  }

  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const [session, contest] = await Promise.all([
    getSessionData(sessionToken),
    getContestByInviteToken(inviteToken),
  ]);

  if (!contest) {
    return NextResponse.json(
      { error: "This invite link is invalid or has expired." },
      { status: 404 }
    );
  }

  const isEnrolled =
    canManageContest(session.user, contest) ||
    (session.user ? session.enrolledContestIds.includes(contest.id) : false);

  return NextResponse.json({
    contest: {
      id: contest.id,
      title: contest.title,
      description: contest.description,
      organizerName: contest.organizerName,
      visibility: contest.visibility ?? "public",
      strictMode: contest.strictMode,
      roundCount: contest.rounds.length,
    },
    isEnrolled,
    serverNow: Date.now(),
  });
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const inviteToken = String(body.token ?? body.inviteToken ?? "").trim();
    const cookieStore = await cookies();
    const sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = await getSessionData(sessionToken);

    if (!session.user) {
      return NextResponse.json(
        { error: "Please sign in to accept this contest invitation." },
        { status: 401 }
      );
    }

    const res = await enrollUserByInviteToken(session.user.id, inviteToken);
    if (res.error || !res.contest) {
      return NextResponse.json(
        { error: res.error || "Invalid invite link" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      contest: {
        id: res.contest.id,
        title: res.contest.title,
      },
      enrolledContestIds: res.enrolledContestIds,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to accept invite" },
      { status: 500 }
    );
  }
}
