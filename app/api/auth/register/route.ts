import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getSessionCookieOptions, SESSION_COOKIE_NAME } from "@/lib/auth";
import { createSession, registerUser } from "@/lib/db";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export async function POST(request: Request) {
  try {
    const ip = getClientIp(request);
    const rl = checkRateLimit(`register:${ip}`, 10, 10 * 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many registration attempts. Try again in ${rl.retryAfterSec}s.` },
        { status: 429 }
      );
    }

    const body = await request.json();
    const name = String(body.name ?? "").trim();
    const email = String(body.email ?? "").trim();
    const password = String(body.password ?? "");

    // Never allow self-assigning moderator/admin privileges via public registration
    const res = await registerUser({
      name,
      email,
      password,
      role: "participant",
    });
    if (res.error || !res.user) {
      return NextResponse.json(
        { error: res.error || "Registration failed" },
        { status: 400 }
      );
    }

    const token = await createSession(res.user.id);
    const cookieStore = await cookies();
    cookieStore.set(SESSION_COOKIE_NAME, token, getSessionCookieOptions(request));

    return NextResponse.json(
      { user: res.user, enrolledContestIds: [] },
      { status: 201 }
    );
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Registration failed" },
      { status: 500 }
    );
  }
}
