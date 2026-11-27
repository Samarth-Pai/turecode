import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { enrollUserByJoinCode, getSessionData } from "@/lib/db";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const joinCode = String(body.joinCode ?? "").trim();
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = await getSessionData(token);

    if (!session.user) {
      return NextResponse.json(
        { error: "Please sign in before joining a contest." },
        { status: 401 }
      );
    }

    const ip = getClientIp(request);
    const rl = checkRateLimit(
      `join_code:${session.user.id}:${ip}`,
      15,
      5 * 60 * 1000
    );
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many join code attempts. Try again in ${rl.retryAfterSec}s.` },
        { status: 429 }
      );
    }

    const res = await enrollUserByJoinCode(session.user.id, joinCode);
    if (res.error || !res.contest) {
      return NextResponse.json(
        { error: res.error || "Invalid joining code" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      contest: res.contest,
      enrolledContestIds: res.enrolledContestIds,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to join contest" },
      { status: 500 }
    );
  }
}
