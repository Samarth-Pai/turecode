import crypto from "node:crypto";
import { and, asc, desc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { hashPassword, verifyPassword } from "./auth";
import {
  buildLegacyCStubWithoutAutoArrayLengths,
  compileDslToStubs,
} from "./dsl";
import { type DrizzleDb, getDb } from "./postgres";
import * as schema from "./schema";
import {
  canAccessQuestion,
  canEditQuestion,
  canManageContest,
  isGlobalQuestion,
  sanitizeQuestionForParticipant,
  type CodingSubmission,
  type Contest,
  type ContestEnrollment,
  type ContestVisibility,
  type DatabaseSchema,
  type LeaderboardEntry,
  type MCQSubmission,
  type Question,
  type ScoreOverride,
  type User,
  type UserRole,
} from "./types";

type DbOrTx = DrizzleDb | Parameters<Parameters<DrizzleDb["transaction"]>[0]>[0];

export function generateJoinCode(prefix = "TC"): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return `${prefix}-${code}`;
}

export function generateInviteToken(): string {
  return `inv-${crypto.randomBytes(10).toString("hex")}`;
}

function mapContestRow(
  r: typeof schema.contests.$inferSelect,
  enrolledUserIds: string[] = []
): Contest {
  return {
    id: r.id,
    title: r.title,
    slug: r.slug,
    joinCode: r.joinCode,
    inviteToken: r.inviteToken ?? undefined,
    visibility: (r.visibility as ContestVisibility) || "public",
    strictMode: Boolean(r.strictMode),
    description: r.description,
    organizerId: r.organizerId,
    organizerName: r.organizerName,
    createdAt: r.createdAt.toISOString(),
    rounds: Array.isArray(r.rounds) ? r.rounds : [],
    enrolledUserIds,
  };
}

function normalizeQuestionData(
  row: Pick<typeof schema.questions.$inferSelect, "ownerId" | "isGlobal" | "data">
): Question {
  const q = row.data;
  const normalized: Question = {
    ...q,
    ownerId: q.ownerId ?? row.ownerId ?? undefined,
    isGlobal:
      typeof q.isGlobal === "boolean"
        ? q.isGlobal
        : row.ownerId
        ? Boolean(row.isGlobal)
        : true,
  };

  // Automatically upgrade stored legacy C array stubs that lacked array-length parameters
  // (while preserving any manually customized C stubs).
  if (normalized.kind === "coding" && normalized.useDslStubs && normalized.dslSource) {
    const compiled = compileDslToStubs(normalized.dslSource);
    if (
      compiled.valid &&
      compiled.functionDef &&
      normalized.codeStubs?.c &&
      compiled.stubs.c.body !== normalized.codeStubs.c.body
    ) {
      const legacyBody = buildLegacyCStubWithoutAutoArrayLengths(compiled.functionDef);
      if (normalized.codeStubs.c.body.trim() === legacyBody.trim()) {
        return {
          ...normalized,
          codeStubs: {
            ...normalized.codeStubs,
            c: compiled.stubs.c,
          },
        };
      }
    }
  }

  return normalized;
}

// ---------- Short-Lived Session Cache (Free-Tier Connection Saver) ----------

const sessionCache = new Map<
  string,
  { expiresAtMs: number; user: User | null; enrolledContestIds: string[] }
>();
const SESSION_CACHE_TTL_MS = 1500;

export function invalidateSessionCache(token?: string) {
  if (token) {
    sessionCache.delete(token);
  } else {
    sessionCache.clear();
  }
}

// ---------- Legacy Snapshot Helpers (CLI / Seed Compatibility, Diff-Optimized) ----------

async function fetchSnapshot(db: DbOrTx): Promise<DatabaseSchema> {
  const [
    usersRows,
    questionsRows,
    contestsRows,
    enrollmentsRows,
    mcqRows,
    codingRows,
    attemptsRows,
    overridesRows,
  ] = await Promise.all([
    db
      .select({
        id: schema.users.id,
        name: schema.users.name,
        handle: schema.users.handle,
        email: schema.users.email,
        role: schema.users.role,
      })
      .from(schema.users)
      .orderBy(asc(schema.users.createdAt)),
    db
      .select({
        ownerId: schema.questions.ownerId,
        isGlobal: schema.questions.isGlobal,
        data: schema.questions.data,
      })
      .from(schema.questions)
      .orderBy(asc(schema.questions.createdAt)),
    db.select().from(schema.contests).orderBy(desc(schema.contests.createdAt)),
    db.select().from(schema.contestEnrollments),
    db
      .select()
      .from(schema.mcqSubmissions)
      .orderBy(asc(schema.mcqSubmissions.submittedAt)),
    db
      .select()
      .from(schema.codingSubmissions)
      .orderBy(asc(schema.codingSubmissions.submittedAt)),
    db.select().from(schema.questionAttempts),
    db.select().from(schema.scoreOverrides),
  ]);

  const enrollments: ContestEnrollment[] = enrollmentsRows.map((r) => ({
    contestId: r.contestId,
    userId: r.userId,
    joinedAt: r.joinedAt.toISOString(),
  }));

  const enrolledByContest = new Map<string, string[]>();
  for (const e of enrollments) {
    const arr = enrolledByContest.get(e.contestId) ?? [];
    arr.push(e.userId);
    enrolledByContest.set(e.contestId, arr);
  }

  return {
    users: usersRows,
    questions: questionsRows.map(normalizeQuestionData),
    contests: contestsRows.map((r) =>
      mapContestRow(r, enrolledByContest.get(r.id) ?? [])
    ),
    contestEnrollments: enrollments,
    mcqSubmissions: mcqRows.map((r) => ({
      id: r.id,
      contestId: r.contestId,
      roundId: r.roundId,
      questionId: r.questionId,
      userId: r.userId,
      selectedOptionId: r.selectedOptionId,
      isCorrect: r.isCorrect,
      score: r.score,
      timeTakenSeconds: r.timeTakenSeconds ?? 0,
      submittedAt: r.submittedAt.toISOString(),
    })),
    codingSubmissions: codingRows.map((r) => ({
      id: r.id,
      contestId: r.contestId,
      roundId: r.roundId,
      questionId: r.questionId,
      userId: r.userId,
      language: r.language,
      sourceCode: r.sourceCode,
      fullSourceCode: r.fullSourceCode,
      status: r.status,
      score: r.score,
      maxScore: r.maxScore,
      passedCount: r.passedCount,
      totalCount: r.totalCount,
      executionTimeMs: r.executionTimeMs,
      timeTakenSeconds: r.timeTakenSeconds ?? 0,
      runId: r.runId,
      compileError: r.compileError ?? undefined,
      testCaseResults: Array.isArray(r.testCaseResults) ? r.testCaseResults : [],
      submittedAt: r.submittedAt.toISOString(),
    })),
    questionAttempts: attemptsRows.map((r) => ({
      contestId: r.contestId,
      roundId: r.roundId,
      questionId: r.questionId,
      userId: r.userId,
      startedAt: r.startedAt.toISOString(),
    })),
    scoreOverrides: overridesRows.map((r) => ({
      contestId: r.contestId,
      roundId: r.roundId,
      userId: r.userId,
      overrideScore: r.overrideScore,
      reason: r.reason,
      updatedBy: r.updatedBy,
      updatedAt: r.updatedAt.toISOString(),
    })),
  };
}

export async function readDb(): Promise<DatabaseSchema> {
  const db = await getDb();
  return fetchSnapshot(db);
}

let mutateQueue: Promise<unknown> = Promise.resolve();

export async function mutateDb<T>(
  mutator: (db: DatabaseSchema) => Promise<T> | T
): Promise<T> {
  const run = mutateQueue.then(async () => {
    const db = await getDb();
    return db.transaction(async (tx) => {
      const snapshot = await fetchSnapshot(tx);
      const prevQuestionsJson = new Map(
        snapshot.questions.map((q) => [q.id, JSON.stringify(q)])
      );
      const prevContestsJson = new Map(
        snapshot.contests.map((c) => [c.id, JSON.stringify(c)])
      );
      const prevMcqIds = new Set(snapshot.mcqSubmissions.map((m) => m.id));
      const prevCodingIds = new Set(snapshot.codingSubmissions.map((c) => c.id));

      const result = await mutator(snapshot);

      const nextQuestionIds = new Set(snapshot.questions.map((q) => q.id));
      const deletedQIds = [...prevQuestionsJson.keys()].filter(
        (id) => !nextQuestionIds.has(id)
      );
      if (deletedQIds.length > 0) {
        await tx
          .delete(schema.questions)
          .where(inArray(schema.questions.id, deletedQIds));
      }
      const dirtyQuestions = snapshot.questions.filter(
        (q) => prevQuestionsJson.get(q.id) !== JSON.stringify(q)
      );
      for (const q of dirtyQuestions) {
        await tx
          .insert(schema.questions)
          .values({
            id: q.id,
            kind: q.kind,
            ownerId: q.ownerId ?? null,
            isGlobal: isGlobalQuestion(q),
            data: q,
          })
          .onConflictDoUpdate({
            target: schema.questions.id,
            set: {
              kind: q.kind,
              ownerId: q.ownerId ?? null,
              isGlobal: isGlobalQuestion(q),
              data: q,
            },
          });
      }

      const nextContestIds = new Set(snapshot.contests.map((c) => c.id));
      const deletedCIds = [...prevContestsJson.keys()].filter(
        (id) => !nextContestIds.has(id)
      );
      if (deletedCIds.length > 0) {
        await tx
          .delete(schema.contests)
          .where(inArray(schema.contests.id, deletedCIds));
      }
      const dirtyContests = snapshot.contests.filter(
        (c) => prevContestsJson.get(c.id) !== JSON.stringify(c)
      );
      for (const c of dirtyContests) {
        const joinCode = c.joinCode || generateJoinCode();
        const inviteToken = c.inviteToken || generateInviteToken();
        const visibility = c.visibility || "public";
        await tx
          .insert(schema.contests)
          .values({
            id: c.id,
            title: c.title,
            slug: c.slug,
            joinCode,
            inviteToken,
            visibility,
            strictMode: Boolean(c.strictMode),
            description: c.description,
            organizerId: c.organizerId,
            organizerName: c.organizerName,
            createdAt: new Date(c.createdAt),
            rounds: c.rounds,
          })
          .onConflictDoUpdate({
            target: schema.contests.id,
            set: {
              title: c.title,
              slug: c.slug,
              joinCode,
              inviteToken,
              visibility,
              strictMode: Boolean(c.strictMode),
              description: c.description,
              rounds: c.rounds,
            },
          });
      }

      const nextMcqIds = new Set(snapshot.mcqSubmissions.map((m) => m.id));
      const deletedMcqIds = [...prevMcqIds].filter((id) => !nextMcqIds.has(id));
      if (deletedMcqIds.length > 0) {
        await tx
          .delete(schema.mcqSubmissions)
          .where(inArray(schema.mcqSubmissions.id, deletedMcqIds));
      }
      const newMcqs = snapshot.mcqSubmissions.filter((m) => !prevMcqIds.has(m.id));
      if (newMcqs.length > 0) {
        await tx
          .insert(schema.mcqSubmissions)
          .values(
            newMcqs.map((m) => ({
              id: m.id,
              contestId: m.contestId,
              roundId: m.roundId,
              questionId: m.questionId,
              userId: m.userId,
              selectedOptionId: m.selectedOptionId,
              isCorrect: m.isCorrect,
              score: m.score,
              timeTakenSeconds: m.timeTakenSeconds ?? 0,
              submittedAt: new Date(m.submittedAt),
            }))
          )
          .onConflictDoNothing();
      }

      const nextCodingIds = new Set(snapshot.codingSubmissions.map((s) => s.id));
      const deletedCodingIds = [...prevCodingIds].filter(
        (id) => !nextCodingIds.has(id)
      );
      if (deletedCodingIds.length > 0) {
        await tx
          .delete(schema.codingSubmissions)
          .where(inArray(schema.codingSubmissions.id, deletedCodingIds));
      }
      const newCodings = snapshot.codingSubmissions.filter(
        (s) => !prevCodingIds.has(s.id)
      );
      if (newCodings.length > 0) {
        await tx
          .insert(schema.codingSubmissions)
          .values(
            newCodings.map((s) => ({
              id: s.id,
              contestId: s.contestId,
              roundId: s.roundId,
              questionId: s.questionId,
              userId: s.userId,
              language: s.language,
              sourceCode: s.sourceCode,
              fullSourceCode: s.fullSourceCode,
              status: s.status,
              score: s.score,
              maxScore: s.maxScore,
              passedCount: s.passedCount,
              totalCount: s.totalCount,
              executionTimeMs: s.executionTimeMs,
              timeTakenSeconds: s.timeTakenSeconds ?? 0,
              runId: s.runId,
              compileError: s.compileError ?? null,
              testCaseResults: s.testCaseResults,
              submittedAt: new Date(s.submittedAt),
            }))
          )
          .onConflictDoNothing();
      }

      return result;
    });
  });
  mutateQueue = run.catch(() => undefined);
  return run;
}

// ---------- Fast Targeted Auth & Session Queries ----------

export async function authenticateUser(
  email: string,
  password: string
): Promise<User | null> {
  const db = await getDb();
  const normalized = email.trim().toLowerCase();
  const rows = await db
    .select()
    .from(schema.users)
    .where(sql`LOWER(${schema.users.email}) = ${normalized}`)
    .limit(1);

  const row = rows[0];
  if (!row || !verifyPassword(password, row.passwordHash)) {
    return null;
  }

  return {
    id: row.id,
    name: row.name,
    handle: row.handle,
    email: row.email,
    role: row.role,
  };
}

export async function registerUser(input: {
  name: string;
  email: string;
  password: string;
  role: UserRole;
}): Promise<{ user?: User; error?: string }> {
  const db = await getDb();
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  if (!name || !emailValid || input.password.length < 8) {
    return {
      error: "Name, valid email, and password (at least 8 characters) are required.",
    };
  }

  const existing = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(sql`LOWER(${schema.users.email}) = ${email}`)
    .limit(1);

  if (existing.length > 0) {
    return { error: "An account with this email already exists." };
  }

  const baseHandle =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "") || "coder";
  const handle = `${baseHandle}_${crypto.randomInt(100, 999)}`;
  const id = `user-${crypto.randomUUID().slice(0, 8)}`;
  const passwordHash = hashPassword(input.password);
  const role: UserRole = input.role === "moderator" ? "moderator" : "participant";

  await db.insert(schema.users).values({
    id,
    name,
    handle,
    email,
    passwordHash,
    role,
  });

  return { user: { id, name, handle, email, role } };
}

export async function createSession(userId: string): Promise<string> {
  const db = await getDb();
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  await db.insert(schema.sessions).values({
    token,
    userId,
    expiresAt,
  });
  return token;
}

export async function getSessionData(token: string | undefined): Promise<{
  user: User | null;
  enrolledContestIds: string[];
}> {
  if (!token) {
    return { user: null, enrolledContestIds: [] };
  }

  const now = Date.now();
  const cached = sessionCache.get(token);
  if (cached && cached.expiresAtMs > now) {
    return { user: cached.user, enrolledContestIds: cached.enrolledContestIds };
  }

  const db = await getDb();
  const rows = await db
    .select({
      id: schema.users.id,
      name: schema.users.name,
      handle: schema.users.handle,
      email: schema.users.email,
      role: schema.users.role,
      enrolledIds: sql<string[]>`COALESCE((
        SELECT ARRAY_AGG(ce.contest_id)
        FROM contest_enrollments ce
        WHERE ce.user_id = ${schema.users.id}
      ), ARRAY[]::text[])`,
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(
      and(
        eq(schema.sessions.token, token),
        gt(schema.sessions.expiresAt, new Date())
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row) {
    sessionCache.set(token, {
      expiresAtMs: now + SESSION_CACHE_TTL_MS,
      user: null,
      enrolledContestIds: [],
    });
    return { user: null, enrolledContestIds: [] };
  }

  const user: User = {
    id: row.id,
    name: row.name,
    handle: row.handle,
    email: row.email,
    role: row.role,
  };
  const enrolledContestIds = Array.isArray(row.enrolledIds)
    ? row.enrolledIds.filter(Boolean)
    : [];

  sessionCache.set(token, {
    expiresAtMs: now + SESSION_CACHE_TTL_MS,
    user,
    enrolledContestIds,
  });

  return { user, enrolledContestIds };
}

export async function deleteSession(token: string | undefined): Promise<void> {
  if (!token) return;
  invalidateSessionCache(token);
  const db = await getDb();
  await db.delete(schema.sessions).where(eq(schema.sessions.token, token));
}

export async function findUserByEmailOrHandle(
  identifier: string
): Promise<User | null> {
  const cleaned = identifier.trim().replace(/^@/, "").toLowerCase();
  if (!cleaned) return null;
  const db = await getDb();
  const rows = await db
    .select({
      id: schema.users.id,
      name: schema.users.name,
      handle: schema.users.handle,
      email: schema.users.email,
      role: schema.users.role,
    })
    .from(schema.users)
    .where(
      or(
        sql`LOWER(${schema.users.email}) = ${cleaned}`,
        sql`LOWER(${schema.users.handle}) = ${cleaned}`
      )
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function getUserByIdLight(userId: string): Promise<User | null> {
  if (!userId) return null;
  const db = await getDb();
  const rows = await db
    .select({
      id: schema.users.id,
      name: schema.users.name,
      handle: schema.users.handle,
      email: schema.users.email,
      role: schema.users.role,
    })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  return rows[0] ?? null;
}

// ---------- Fast Targeted Contest & Invite Queries ----------

export async function listContestsForPortal(input: {
  user: User | null;
  enrolledContestIds: string[];
  includeQuestions?: boolean;
}): Promise<{
  contests: Contest[];
  questions: Question[];
  stats: {
    totalContests: number;
    totalQuestions: number;
    totalSubmissions: number;
  };
}> {
  const db = await getDb();
  const isMod = input.user?.role === "moderator";
  const enrolledSet = new Set(input.enrolledContestIds);

  const [contestsRows, statsRows, accessibleQuestions] = await Promise.all([
    db.select().from(schema.contests).orderBy(desc(schema.contests.createdAt)),
    db.execute<{
      q_count: number;
      sub_count: number;
    }>(sql`
      SELECT
        (SELECT COUNT(*)::int FROM questions WHERE is_global = true) AS q_count,
        ((SELECT COUNT(*)::int FROM mcq_submissions) + (SELECT COUNT(*)::int FROM coding_submissions)) AS sub_count
    `),
    input.includeQuestions && input.user
      ? listAccessibleQuestions(input.user).then((qs) =>
          qs.map((q) =>
            canEditQuestion(input.user, q) ? q : sanitizeQuestionForParticipant(q)
          )
        )
      : Promise.resolve([]),
  ]);

  const visibleRows = contestsRows.filter((r) => {
    if (isMod) return true;
    const vis = (r.visibility as ContestVisibility) || "public";
    if (vis === "public") return true;
    if (input.user && r.organizerId === input.user.id) return true;
    if (enrolledSet.has(r.id)) return true;
    return false;
  });

  const visibleIds = visibleRows.map((r) => r.id);
  const enrollmentRows =
    visibleIds.length > 0
      ? await db
          .select()
          .from(schema.contestEnrollments)
          .where(inArray(schema.contestEnrollments.contestId, visibleIds))
      : [];

  const enrolledByContest = new Map<string, string[]>();
  for (const e of enrollmentRows) {
    const list = enrolledByContest.get(e.contestId) ?? [];
    list.push(e.userId);
    enrolledByContest.set(e.contestId, list);
  }

  const contests = visibleRows.map((r) => {
    const mapped = mapContestRow(r, enrolledByContest.get(r.id) ?? []);
    const canManage = canManageContest(input.user, mapped);
    return {
      ...mapped,
      joinCode: canManage ? mapped.joinCode : "",
      inviteToken: canManage ? mapped.inviteToken : undefined,
      enrolledUserIds: canManage ? mapped.enrolledUserIds : undefined,
    };
  });

  const statRow = statsRows.rows[0];
  return {
    contests,
    questions: accessibleQuestions,
    stats: {
      totalContests: contests.filter((c) => c.visibility !== "private").length || contests.length,
      totalQuestions: Number(statRow?.q_count ?? 0),
      totalSubmissions: Number(statRow?.sub_count ?? 0),
    },
  };
}

export async function getContestByIdLight(contestId: string): Promise<Contest | null> {
  if (!contestId) return null;
  const db = await getDb();
  const [rows, enrollments] = await Promise.all([
    db
      .select()
      .from(schema.contests)
      .where(eq(schema.contests.id, contestId))
      .limit(1),
    db
      .select({ userId: schema.contestEnrollments.userId })
      .from(schema.contestEnrollments)
      .where(eq(schema.contestEnrollments.contestId, contestId)),
  ]);
  if (!rows[0]) return null;
  return mapContestRow(
    rows[0],
    enrollments.map((e) => e.userId)
  );
}

export async function getContestByInviteToken(
  inviteToken: string
): Promise<Contest | null> {
  const cleaned = inviteToken.trim();
  if (!cleaned) return null;
  const db = await getDb();
  const rows = await db
    .select()
    .from(schema.contests)
    .where(eq(schema.contests.inviteToken, cleaned))
    .limit(1);
  if (!rows[0]) return null;
  return mapContestRow(rows[0]);
}

export async function createContestDirect(contest: Contest): Promise<Contest> {
  const db = await getDb();
  let joinCode = contest.joinCode || generateJoinCode();
  const inviteToken = contest.inviteToken || generateInviteToken();
  const visibility: ContestVisibility = contest.visibility || "public";

  for (let attempt = 0; attempt < 5; attempt++) {
    const dup = await db
      .select({ id: schema.contests.id })
      .from(schema.contests)
      .where(sql`UPPER(${schema.contests.joinCode}) = ${joinCode.toUpperCase()}`)
      .limit(1);
    if (dup.length === 0) break;
    joinCode = generateJoinCode();
  }

  await db.insert(schema.contests).values({
    id: contest.id,
    title: contest.title,
    slug: contest.slug,
    joinCode,
    inviteToken,
    visibility,
    strictMode: Boolean(contest.strictMode),
    description: contest.description,
    organizerId: contest.organizerId,
    organizerName: contest.organizerName,
    createdAt: new Date(contest.createdAt),
    rounds: contest.rounds,
  });

  if (contest.organizerId) {
    await db
      .insert(schema.contestEnrollments)
      .values({ contestId: contest.id, userId: contest.organizerId })
      .onConflictDoNothing()
      .catch(() => undefined);
    invalidateSessionCache();
  }

  return {
    ...contest,
    joinCode,
    inviteToken,
    visibility,
    enrolledUserIds: contest.organizerId ? [contest.organizerId] : [],
  };
}

export async function updateContestDirect<T>(
  contestId: string,
  updater: (contest: Contest) => Promise<T> | T
): Promise<T | null> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(schema.contests)
    .where(eq(schema.contests.id, contestId))
    .limit(1);
  if (!rows[0]) return null;

  const contest = mapContestRow(rows[0]);
  const res = await updater(contest);

  await db
    .update(schema.contests)
    .set({
      title: contest.title,
      slug: contest.slug,
      joinCode: contest.joinCode,
      inviteToken: contest.inviteToken ?? generateInviteToken(),
      visibility: contest.visibility ?? "public",
      strictMode: Boolean(contest.strictMode),
      description: contest.description,
      rounds: contest.rounds,
    })
    .where(eq(schema.contests.id, contestId));

  return res;
}

export async function deleteContestDirect(contestId: string): Promise<boolean> {
  const db = await getDb();
  const deleted = await db
    .delete(schema.contests)
    .where(eq(schema.contests.id, contestId))
    .returning({ id: schema.contests.id });
  invalidateSessionCache();
  return deleted.length > 0;
}

export async function enrollUserByJoinCode(
  userId: string,
  joinCode: string
): Promise<{
  contest?: { id: string; title: string; joinCode: string };
  enrolledContestIds?: string[];
  error?: string;
}> {
  const normalized = joinCode.trim().toUpperCase();
  if (!normalized) {
    return { error: "Please enter a valid joining code." };
  }

  const db = await getDb();
  const contestRows = await db
    .select({
      id: schema.contests.id,
      title: schema.contests.title,
      joinCode: schema.contests.joinCode,
    })
    .from(schema.contests)
    .where(sql`UPPER(TRIM(${schema.contests.joinCode})) = ${normalized}`)
    .limit(1);

  const contest = contestRows[0];
  if (!contest) {
    return { error: `No contest found with joining code "${normalized}".` };
  }

  await db
    .insert(schema.contestEnrollments)
    .values({ contestId: contest.id, userId })
    .onConflictDoNothing();

  invalidateSessionCache();

  const enrRows = await db
    .select({ contestId: schema.contestEnrollments.contestId })
    .from(schema.contestEnrollments)
    .where(eq(schema.contestEnrollments.userId, userId));

  return {
    contest,
    enrolledContestIds: enrRows.map((r) => r.contestId),
  };
}

export async function enrollUserByInviteToken(
  userId: string,
  inviteToken: string
): Promise<{
  contest?: Contest;
  enrolledContestIds?: string[];
  error?: string;
}> {
  const contest = await getContestByInviteToken(inviteToken);
  if (!contest) {
    return { error: "This invite link is invalid or has expired." };
  }

  const db = await getDb();
  await db
    .insert(schema.contestEnrollments)
    .values({ contestId: contest.id, userId })
    .onConflictDoNothing();

  invalidateSessionCache();

  const enrRows = await db
    .select({ contestId: schema.contestEnrollments.contestId })
    .from(schema.contestEnrollments)
    .where(eq(schema.contestEnrollments.userId, userId));

  return {
    contest,
    enrolledContestIds: enrRows.map((r) => r.contestId),
  };
}

// ---------- Fast Targeted Question & Sharing Queries ----------

export async function getQuestionsByIds(ids: string[]): Promise<Question[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return [];
  const db = await getDb();
  const rows = await db
    .select({
      ownerId: schema.questions.ownerId,
      isGlobal: schema.questions.isGlobal,
      data: schema.questions.data,
    })
    .from(schema.questions)
    .where(inArray(schema.questions.id, unique));
  return rows.map(normalizeQuestionData);
}

export async function getQuestionById(id: string): Promise<Question | null> {
  const list = await getQuestionsByIds([id]);
  return list[0] ?? null;
}

export async function listAccessibleQuestions(
  user: User | null | undefined
): Promise<Question[]> {
  const db = await getDb();
  // Filter in SQL to avoid transferring private questions owned by unrelated users
  const whereClause = !user
    ? eq(schema.questions.isGlobal, true)
    : user.role === "moderator"
    ? or(
        eq(schema.questions.isGlobal, true),
        eq(schema.questions.ownerId, user.id),
        sql`COALESCE((${schema.questions.data}->>'allowModeratorAccess')::boolean, false) = true`,
        sql`EXISTS (
          SELECT 1 FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(${schema.questions.data}->'sharedWith') = 'array'
              THEN ${schema.questions.data}->'sharedWith'
              ELSE '[]'::jsonb
            END
          ) elem WHERE elem->>'userId' = ${user.id}
        )`
      )
    : or(
        eq(schema.questions.isGlobal, true),
        eq(schema.questions.ownerId, user.id),
        sql`EXISTS (
          SELECT 1 FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(${schema.questions.data}->'sharedWith') = 'array'
              THEN ${schema.questions.data}->'sharedWith'
              ELSE '[]'::jsonb
            END
          ) elem WHERE elem->>'userId' = ${user.id}
        )`
      );

  const rows = await db
    .select({
      ownerId: schema.questions.ownerId,
      isGlobal: schema.questions.isGlobal,
      data: schema.questions.data,
    })
    .from(schema.questions)
    .where(whereClause)
    .orderBy(desc(schema.questions.createdAt));

  return rows.map(normalizeQuestionData).filter((q) => canAccessQuestion(user, q));
}

export async function findCodingDuplicateTitleForUser(
  title: string,
  user: User | null | undefined
): Promise<Question | null> {
  const accessible = await listAccessibleQuestions(user);
  const norm = title.trim().toLowerCase();
  return (
    accessible.find(
      (q) => q.kind === "coding" && q.title.trim().toLowerCase() === norm
    ) ?? null
  );
}

export async function upsertQuestionsDirect(items: Question[]): Promise<void> {
  if (items.length === 0) return;
  const db = await getDb();
  for (const q of items) {
    const globalFlag = isGlobalQuestion(q);
    await db
      .insert(schema.questions)
      .values({
        id: q.id,
        kind: q.kind,
        ownerId: q.ownerId ?? null,
        isGlobal: globalFlag,
        data: { ...q, isGlobal: globalFlag },
      })
      .onConflictDoUpdate({
        target: schema.questions.id,
        set: {
          kind: q.kind,
          ownerId: q.ownerId ?? null,
          isGlobal: globalFlag,
          data: { ...q, isGlobal: globalFlag },
        },
      });
  }
}

export async function deleteQuestionDirect(questionId: string): Promise<boolean> {
  const db = await getDb();
  const deleted = await db
    .delete(schema.questions)
    .where(eq(schema.questions.id, questionId))
    .returning({ id: schema.questions.id });

  if (deleted.length === 0) return false;

  // Clean up references only in contests whose rounds JSON mentions this questionId
  const affectedContests = await db
    .select()
    .from(schema.contests)
    .where(sql`${schema.contests.rounds}::text LIKE ${`%${questionId}%`}`);

  for (const c of affectedContests) {
    const rounds = Array.isArray(c.rounds) ? c.rounds : [];
    for (const r of rounds) {
      r.questionIds = r.questionIds.filter((id) => id !== questionId);
      if (r.sections) {
        for (const s of r.sections) {
          s.questionIds = s.questionIds.filter((id) => id !== questionId);
        }
      }
    }
    await db
      .update(schema.contests)
      .set({ rounds })
      .where(eq(schema.contests.id, c.id));
  }

  return true;
}

// ---------- Attempts, Violations, Overrides & Submissions ----------

export async function startQuestionAttempts(input: {
  contestId: string;
  roundId: string;
  questionIds: string[];
  userId: string;
}): Promise<void> {
  const { contestId, roundId, questionIds, userId } = input;
  const uniqueIds = [...new Set(questionIds.filter(Boolean))];
  if (uniqueIds.length === 0) return;

  const db = await getDb();
  await db
    .insert(schema.questionAttempts)
    .values(
      uniqueIds.map((qId) => ({
        contestId,
        roundId,
        questionId: qId,
        userId,
      }))
    )
    .onConflictDoNothing();
}

export async function computeSolveTimeSeconds(input: {
  contestId: string;
  roundId: string;
  questionId: string;
  userId: string;
  roundStartTimeIso?: string;
}): Promise<number> {
  const db = await getDb();
  const rows = await db
    .select({ startedAt: schema.questionAttempts.startedAt })
    .from(schema.questionAttempts)
    .where(
      and(
        eq(schema.questionAttempts.contestId, input.contestId),
        eq(schema.questionAttempts.roundId, input.roundId),
        eq(schema.questionAttempts.questionId, input.questionId),
        eq(schema.questionAttempts.userId, input.userId)
      )
    )
    .limit(1);

  const startMs = rows[0]?.startedAt
    ? rows[0].startedAt.getTime()
    : input.roundStartTimeIso
    ? new Date(input.roundStartTimeIso).getTime()
    : Date.now();

  if (Number.isNaN(startMs)) return 1;
  return Math.max(1, Math.round((Date.now() - startMs) / 1000));
}

export async function recordProctoringViolation(
  contestId: string,
  userId: string,
  reason: string
): Promise<{ count: number; lastReason: string }> {
  const db = await getDb();
  const rows = await db
    .insert(schema.proctoringViolations)
    .values({
      contestId,
      userId,
      count: 1,
      lastReason: reason,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [
        schema.proctoringViolations.contestId,
        schema.proctoringViolations.userId,
      ],
      set: {
        count: sql`${schema.proctoringViolations.count} + 1`,
        lastReason: reason,
        updatedAt: new Date(),
      },
    })
    .returning({
      count: schema.proctoringViolations.count,
      lastReason: schema.proctoringViolations.lastReason,
    });

  return {
    count: rows[0]?.count ?? 1,
    lastReason: rows[0]?.lastReason ?? reason,
  };
}

export async function resetProctoringViolation(
  contestId: string,
  userId: string
): Promise<{ count: number; lastReason: string }> {
  const db = await getDb();
  await db
    .insert(schema.proctoringViolations)
    .values({
      contestId,
      userId,
      count: 0,
      lastReason: "Reset by organizer",
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [
        schema.proctoringViolations.contestId,
        schema.proctoringViolations.userId,
      ],
      set: {
        count: 0,
        lastReason: "Reset by organizer",
        updatedAt: new Date(),
      },
    });

  return { count: 0, lastReason: "Reset by organizer" };
}

export async function getProctoringViolations(
  contestId: string,
  userId?: string
): Promise<{ userId: string; count: number; lastReason: string; updatedAt: string }[]> {
  const db = await getDb();
  const whereClause = userId
    ? and(
        eq(schema.proctoringViolations.contestId, contestId),
        eq(schema.proctoringViolations.userId, userId)
      )
    : eq(schema.proctoringViolations.contestId, contestId);

  const rows = await db
    .select()
    .from(schema.proctoringViolations)
    .where(whereClause);

  return rows.map((r) => ({
    userId: r.userId,
    count: r.count,
    lastReason: r.lastReason,
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function setScoreOverride(input: {
  contestId: string;
  roundId: string;
  userId: string;
  overrideScore: number;
  reason?: string;
  updatedBy?: string;
}): Promise<ScoreOverride> {
  const db = await getDb();
  const now = new Date();
  const rows = await db
    .insert(schema.scoreOverrides)
    .values({
      contestId: input.contestId,
      roundId: input.roundId,
      userId: input.userId,
      overrideScore: input.overrideScore,
      reason: input.reason ?? "",
      updatedBy: input.updatedBy ?? "",
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        schema.scoreOverrides.contestId,
        schema.scoreOverrides.roundId,
        schema.scoreOverrides.userId,
      ],
      set: {
        overrideScore: input.overrideScore,
        reason: input.reason ?? "",
        updatedBy: input.updatedBy ?? "",
        updatedAt: now,
      },
    })
    .returning();

  const row = rows[0];
  return {
    contestId: row.contestId,
    roundId: row.roundId,
    userId: row.userId,
    overrideScore: row.overrideScore,
    reason: row.reason,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function clearScoreOverride(input: {
  contestId: string;
  roundId: string;
  userId: string;
}): Promise<void> {
  const db = await getDb();
  await db
    .delete(schema.scoreOverrides)
    .where(
      and(
        eq(schema.scoreOverrides.contestId, input.contestId),
        eq(schema.scoreOverrides.roundId, input.roundId),
        eq(schema.scoreOverrides.userId, input.userId)
      )
    );
}

export async function listMcqSubmissionsDirect(filters: {
  contestId?: string | null;
  roundId?: string | null;
  userId?: string | null;
}): Promise<MCQSubmission[]> {
  const db = await getDb();
  const clauses = [];
  if (filters.contestId) clauses.push(eq(schema.mcqSubmissions.contestId, filters.contestId));
  if (filters.roundId) clauses.push(eq(schema.mcqSubmissions.roundId, filters.roundId));
  if (filters.userId) clauses.push(eq(schema.mcqSubmissions.userId, filters.userId));

  const rows = await db
    .select()
    .from(schema.mcqSubmissions)
    .where(clauses.length > 0 ? and(...clauses) : undefined)
    .orderBy(desc(schema.mcqSubmissions.submittedAt));

  return rows.map((r) => ({
    id: r.id,
    contestId: r.contestId,
    roundId: r.roundId,
    questionId: r.questionId,
    userId: r.userId,
    selectedOptionId: r.selectedOptionId,
    isCorrect: r.isCorrect,
    score: r.score,
    timeTakenSeconds: r.timeTakenSeconds ?? 0,
    submittedAt: r.submittedAt.toISOString(),
  }));
}

export async function saveMcqSubmissionsBatch(input: {
  contestId: string;
  roundId: string;
  userId: string;
  submissions: MCQSubmission[];
}): Promise<void> {
  if (input.submissions.length === 0) return;
  const db = await getDb();
  const qIds = input.submissions.map((s) => s.questionId);

  await db.transaction(async (tx) => {
    await tx
      .delete(schema.mcqSubmissions)
      .where(
        and(
          eq(schema.mcqSubmissions.contestId, input.contestId),
          eq(schema.mcqSubmissions.roundId, input.roundId),
          eq(schema.mcqSubmissions.userId, input.userId),
          inArray(schema.mcqSubmissions.questionId, qIds)
        )
      );

    await tx.insert(schema.mcqSubmissions).values(
      input.submissions.map((m) => ({
        id: m.id,
        contestId: m.contestId,
        roundId: m.roundId,
        questionId: m.questionId,
        userId: m.userId,
        selectedOptionId: m.selectedOptionId,
        isCorrect: m.isCorrect,
        score: m.score,
        timeTakenSeconds: m.timeTakenSeconds ?? 0,
        submittedAt: new Date(m.submittedAt),
      }))
    );
  });
}

export async function getUserRoundAttemptsMap(input: {
  contestId: string;
  roundId: string;
  userId: string;
}): Promise<Map<string, Date>> {
  const db = await getDb();
  const rows = await db
    .select({
      questionId: schema.questionAttempts.questionId,
      startedAt: schema.questionAttempts.startedAt,
    })
    .from(schema.questionAttempts)
    .where(
      and(
        eq(schema.questionAttempts.contestId, input.contestId),
        eq(schema.questionAttempts.roundId, input.roundId),
        eq(schema.questionAttempts.userId, input.userId)
      )
    );
  return new Map(rows.map((r) => [r.questionId, r.startedAt]));
}

export async function listCodingSubmissionsDirect(filters: {
  contestId?: string | null;
  roundId?: string | null;
  questionId?: string | null;
  userId?: string | null;
}): Promise<(CodingSubmission & { userName?: string; userHandle?: string })[]> {
  const db = await getDb();
  const clauses = [];
  if (filters.contestId) clauses.push(eq(schema.codingSubmissions.contestId, filters.contestId));
  if (filters.roundId) clauses.push(eq(schema.codingSubmissions.roundId, filters.roundId));
  if (filters.questionId) clauses.push(eq(schema.codingSubmissions.questionId, filters.questionId));
  if (filters.userId) clauses.push(eq(schema.codingSubmissions.userId, filters.userId));

  const rows = await db
    .select({
      sub: schema.codingSubmissions,
      userName: schema.users.name,
      userHandle: schema.users.handle,
    })
    .from(schema.codingSubmissions)
    .leftJoin(schema.users, eq(schema.users.id, schema.codingSubmissions.userId))
    .where(clauses.length > 0 ? and(...clauses) : undefined)
    .orderBy(desc(schema.codingSubmissions.submittedAt));

  return rows.map(({ sub: r, userName, userHandle }) => ({
    id: r.id,
    contestId: r.contestId,
    roundId: r.roundId,
    questionId: r.questionId,
    userId: r.userId,
    userName: userName ?? r.userId,
    userHandle: userHandle ?? r.userId,
    language: r.language,
    sourceCode: r.sourceCode,
    fullSourceCode: r.fullSourceCode,
    status: r.status,
    score: r.score,
    maxScore: r.maxScore,
    passedCount: r.passedCount,
    totalCount: r.totalCount,
    executionTimeMs: r.executionTimeMs,
    timeTakenSeconds: r.timeTakenSeconds ?? 0,
    runId: r.runId,
    compileError: r.compileError ?? undefined,
    testCaseResults: Array.isArray(r.testCaseResults) ? r.testCaseResults : [],
    submittedAt: r.submittedAt.toISOString(),
  }));
}

export async function insertCodingSubmissionDirect(
  s: CodingSubmission
): Promise<void> {
  const db = await getDb();
  await db.insert(schema.codingSubmissions).values({
    id: s.id,
    contestId: s.contestId,
    roundId: s.roundId,
    questionId: s.questionId,
    userId: s.userId,
    language: s.language,
    sourceCode: s.sourceCode,
    fullSourceCode: s.fullSourceCode,
    status: s.status,
    score: s.score,
    maxScore: s.maxScore,
    passedCount: s.passedCount,
    totalCount: s.totalCount,
    executionTimeMs: s.executionTimeMs,
    timeTakenSeconds: s.timeTakenSeconds ?? 0,
    runId: s.runId,
    compileError: s.compileError ?? null,
    testCaseResults: s.testCaseResults,
    submittedAt: new Date(s.submittedAt),
  });
}

// ---------- Contest-Scoped Leaderboard Calculation (1 Parallel Query Batch) ----------

export function getQuestionPoints(q: Question): number {
  if (q.kind === "mcq") return q.points;
  const tcSum = q.testCases.reduce((acc, tc) => acc + tc.points, 0);
  return tcSum > 0 ? tcSum : q.points;
}

export async function getContestLeaderboardDirect(
  contestId: string,
  roundId?: string
): Promise<{
  contest: Contest | null;
  entries: LeaderboardEntry[];
  maxPossibleScore: number;
  mcqSubmissions: MCQSubmission[];
  codingSubmissions: CodingSubmission[];
}> {
  const db = await getDb();
  const contestRows = await db
    .select()
    .from(schema.contests)
    .where(eq(schema.contests.id, contestId))
    .limit(1);

  if (!contestRows[0]) {
    return {
      contest: null,
      entries: [],
      maxPossibleScore: 0,
      mcqSubmissions: [],
      codingSubmissions: [],
    };
  }

  const baseContest = mapContestRow(contestRows[0]);
  const allRoundQuestionIds = [
    ...new Set(baseContest.rounds.flatMap((r) => r.questionIds)),
  ];

  const [
    roundQuestions,
    enrollmentsRows,
    overridesRows,
    mcqRows,
    codingRows,
  ] = await Promise.all([
    getQuestionsByIds(allRoundQuestionIds),
    db
      .select()
      .from(schema.contestEnrollments)
      .where(eq(schema.contestEnrollments.contestId, contestId)),
    db
      .select()
      .from(schema.scoreOverrides)
      .where(eq(schema.scoreOverrides.contestId, contestId)),
    db
      .select()
      .from(schema.mcqSubmissions)
      .where(eq(schema.mcqSubmissions.contestId, contestId))
      .orderBy(desc(schema.mcqSubmissions.submittedAt)),
    db
      .select()
      .from(schema.codingSubmissions)
      .where(eq(schema.codingSubmissions.contestId, contestId))
      .orderBy(desc(schema.codingSubmissions.submittedAt)),
  ]);

  const participantIdSet = new Set<string>(enrollmentsRows.map((e) => e.userId));
  for (const m of mcqRows) participantIdSet.add(m.userId);
  for (const c of codingRows) participantIdSet.add(c.userId);

  const participantIds = [...participantIdSet];
  const usersRows =
    participantIds.length > 0
      ? await db
          .select({
            id: schema.users.id,
            name: schema.users.name,
            handle: schema.users.handle,
            email: schema.users.email,
            role: schema.users.role,
          })
          .from(schema.users)
          .where(inArray(schema.users.id, participantIds))
      : [];

  const contest: Contest = {
    ...baseContest,
    enrolledUserIds: enrollmentsRows.map((e) => e.userId),
  };

  const mcqSubmissions: MCQSubmission[] = mcqRows.map((r) => ({
    id: r.id,
    contestId: r.contestId,
    roundId: r.roundId,
    questionId: r.questionId,
    userId: r.userId,
    selectedOptionId: r.selectedOptionId,
    isCorrect: r.isCorrect,
    score: r.score,
    timeTakenSeconds: r.timeTakenSeconds ?? 0,
    submittedAt: r.submittedAt.toISOString(),
  }));

  const codingSubmissions: CodingSubmission[] = codingRows.map((r) => ({
    id: r.id,
    contestId: r.contestId,
    roundId: r.roundId,
    questionId: r.questionId,
    userId: r.userId,
    language: r.language,
    sourceCode: r.sourceCode,
    fullSourceCode: r.fullSourceCode,
    status: r.status,
    score: r.score,
    maxScore: r.maxScore,
    passedCount: r.passedCount,
    totalCount: r.totalCount,
    executionTimeMs: r.executionTimeMs,
    timeTakenSeconds: r.timeTakenSeconds ?? 0,
    runId: r.runId,
    compileError: r.compileError ?? undefined,
    testCaseResults: Array.isArray(r.testCaseResults) ? r.testCaseResults : [],
    submittedAt: r.submittedAt.toISOString(),
  }));

  const scopedSchema: DatabaseSchema = {
    users: usersRows,
    questions: roundQuestions,
    contests: [contest],
    contestEnrollments: enrollmentsRows.map((e) => ({
      contestId: e.contestId,
      userId: e.userId,
      joinedAt: e.joinedAt.toISOString(),
    })),
    mcqSubmissions,
    codingSubmissions,
    scoreOverrides: overridesRows.map((o) => ({
      contestId: o.contestId,
      roundId: o.roundId,
      userId: o.userId,
      overrideScore: o.overrideScore,
      reason: o.reason,
      updatedBy: o.updatedBy,
      updatedAt: o.updatedAt.toISOString(),
    })),
  };

  const computed = computeLeaderboard(scopedSchema, contestId, roundId);
  return {
    contest,
    entries: computed.entries,
    maxPossibleScore: computed.maxPossibleScore,
    mcqSubmissions: roundId
      ? mcqSubmissions.filter((s) => s.roundId === roundId)
      : mcqSubmissions,
    codingSubmissions: roundId
      ? codingSubmissions.filter((s) => s.roundId === roundId)
      : codingSubmissions,
  };
}

export function computeLeaderboard(
  db: DatabaseSchema,
  contestId: string,
  roundId?: string
): {
  contest: Contest | null;
  entries: LeaderboardEntry[];
  maxPossibleScore: number;
} {
  const contest = db.contests.find((c) => c.id === contestId) ?? null;
  if (!contest) {
    return { contest: null, entries: [], maxPossibleScore: 0 };
  }

  const targetRounds = roundId
    ? contest.rounds.filter((r) => r.id === roundId)
    : contest.rounds;

  const questionMap = new Map<string, Question>(
    db.questions.map((q) => [q.id, q])
  );

  let maxPossibleScore = 0;
  for (const r of targetRounds) {
    for (const qId of r.questionIds) {
      const q = questionMap.get(qId);
      if (q) maxPossibleScore += getQuestionPoints(q);
    }
  }

  const participantIds = new Set<string>(
    db.contestEnrollments
      .filter((e) => e.contestId === contestId)
      .map((e) => e.userId)
  );
  for (const sub of db.mcqSubmissions) {
    if (sub.contestId === contestId) participantIds.add(sub.userId);
  }
  for (const sub of db.codingSubmissions) {
    if (sub.contestId === contestId) participantIds.add(sub.userId);
  }

  const overrides = (db.scoreOverrides ?? []).filter(
    (o) => o.contestId === contestId
  );
  const overrideMap = new Map<string, ScoreOverride>(
    overrides.map((o) => [`${o.roundId}:${o.userId}`, o])
  );

  const userMap = new Map(db.users.map((u) => [u.id, u]));
  const entries: LeaderboardEntry[] = [];

  for (const userId of participantIds) {
    const user = userMap.get(userId);
    if (!user) continue;

    let totalScore = 0;
    let problemsAttempted = 0;
    let problemsSolved = 0;
    let totalSolveTimeSeconds = 0;
    let totalExecutionTimeMs = 0;
    let lastSubmittedAt: string | null = null;
    const roundScores: Record<string, number> = {};
    const originalRoundScores: Record<string, number> = {};
    const overriddenRoundIds: string[] = [];
    const questionSolveTimes: Record<string, number> = {};

    const trackTime = (iso: string) => {
      if (
        !lastSubmittedAt ||
        new Date(iso).getTime() > new Date(lastSubmittedAt).getTime()
      ) {
        lastSubmittedAt = iso;
      }
    };

    for (const round of targetRounds) {
      let rScore = 0;

      if (round.type === "mcq") {
        for (const qId of round.questionIds) {
          const subs = db.mcqSubmissions
            .filter(
              (s) =>
                s.contestId === contestId &&
                s.roundId === round.id &&
                s.questionId === qId &&
                s.userId === userId
            )
            .sort(
              (a, b) =>
                new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
            );

          if (subs.length > 0) {
            const latest = subs[0];
            rScore += latest.score;
            problemsAttempted++;
            if (latest.isCorrect) problemsSolved++;
            const qSec = latest.timeTakenSeconds ?? 0;
            if (qSec > 0) {
              questionSolveTimes[qId] = qSec;
              totalSolveTimeSeconds += qSec;
            }
            trackTime(latest.submittedAt);
          }
        }
      } else {
        for (const qId of round.questionIds) {
          const subs = db.codingSubmissions.filter(
            (s) =>
              s.contestId === contestId &&
              s.roundId === round.id &&
              s.questionId === qId &&
              s.userId === userId
          );

          if (subs.length > 0) {
            problemsAttempted++;
            const best = [...subs].sort((a, b) => {
              if (b.score !== a.score) return b.score - a.score;
              const aSec = a.timeTakenSeconds ?? 0;
              const bSec = b.timeTakenSeconds ?? 0;
              if (aSec > 0 && bSec > 0 && aSec !== bSec) return aSec - bSec;
              if (a.executionTimeMs !== b.executionTimeMs) {
                return a.executionTimeMs - b.executionTimeMs;
              }
              return (
                new Date(a.submittedAt).getTime() - new Date(b.submittedAt).getTime()
              );
            })[0];

            rScore += best.score;
            totalExecutionTimeMs += best.executionTimeMs;
            if (best.status === "Accepted") problemsSolved++;
            const qSec = best.timeTakenSeconds ?? 0;
            if (qSec > 0) {
              questionSolveTimes[qId] = qSec;
              totalSolveTimeSeconds += qSec;
            }
            for (const s of subs) trackTime(s.submittedAt);
          }
        }
      }

      originalRoundScores[round.id] = rScore;
      const override = overrideMap.get(`${round.id}:${userId}`);
      if (override) {
        rScore = override.overrideScore;
        overriddenRoundIds.push(round.id);
      }

      roundScores[round.id] = rScore;
      totalScore += rScore;
    }

    entries.push({
      rank: 0,
      userId: user.id,
      userName: user.name,
      userHandle: user.handle,
      totalScore,
      maxPossibleScore,
      roundScores,
      originalRoundScores,
      overriddenRoundIds,
      problemsAttempted,
      problemsSolved,
      totalSolveTimeSeconds,
      questionSolveTimes,
      totalExecutionTimeMs: Math.round(totalExecutionTimeMs * 100) / 100,
      lastSubmittedAt,
    });
  }

  entries.sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    if (b.problemsSolved !== a.problemsSolved) return b.problemsSolved - a.problemsSolved;
    if (a.problemsAttempted > 0 && b.problemsAttempted > 0) {
      if (a.totalSolveTimeSeconds !== b.totalSolveTimeSeconds) {
        if (a.totalSolveTimeSeconds === 0) return 1;
        if (b.totalSolveTimeSeconds === 0) return -1;
        return a.totalSolveTimeSeconds - b.totalSolveTimeSeconds;
      }
      if (a.totalExecutionTimeMs !== b.totalExecutionTimeMs) {
        return a.totalExecutionTimeMs - b.totalExecutionTimeMs;
      }
    }
    if (a.lastSubmittedAt && b.lastSubmittedAt) {
      return new Date(a.lastSubmittedAt).getTime() - new Date(b.lastSubmittedAt).getTime();
    }
    if (a.lastSubmittedAt) return -1;
    if (b.lastSubmittedAt) return 1;
    return a.userName.localeCompare(b.userName);
  });

  entries.forEach((entry, idx) => {
    entry.rank = idx + 1;
  });

  return { contest, entries, maxPossibleScore };
}
