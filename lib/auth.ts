import crypto from "node:crypto";

export const SESSION_COOKIE_NAME = "turecode_session";

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(":");
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function getSessionCookieOptions(request?: Request) {
  const envOverride = process.env.COOKIE_SECURE?.toLowerCase();
  const forwardedProto = request?.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const isHttpsRequest =
    forwardedProto === "https" || Boolean(request?.url.startsWith("https://"));

  const secure =
    envOverride === "true"
      ? true
      : envOverride === "false"
      ? false
      : isHttpsRequest;

  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: 7 * 24 * 3600,
    secure,
  };
}
