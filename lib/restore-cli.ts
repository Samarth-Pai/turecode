import fs from "node:fs/promises";
import path from "node:path";
import { closeDb, getDb } from "./postgres";
import * as schema from "./schema";

interface BackupPayload {
  version: number;
  exportedAt: string;
  tables: {
    users: (typeof schema.users.$inferInsert)[];
    sessions: (typeof schema.sessions.$inferInsert)[];
    questions: (typeof schema.questions.$inferInsert)[];
    contests: (typeof schema.contests.$inferInsert)[];
    contestEnrollments: (typeof schema.contestEnrollments.$inferInsert)[];
    proctoringViolations: (typeof schema.proctoringViolations.$inferInsert)[];
    questionAttempts: (typeof schema.questionAttempts.$inferInsert)[];
    scoreOverrides: (typeof schema.scoreOverrides.$inferInsert)[];
    mcqSubmissions: (typeof schema.mcqSubmissions.$inferInsert)[];
    codingSubmissions: (typeof schema.codingSubmissions.$inferInsert)[];
  };
}

function toDate(value: Date | string | undefined): Date {
  return value instanceof Date ? value : new Date(value ?? Date.now());
}

async function insertInChunks<T>(
  rows: T[],
  insertChunk: (chunk: T[]) => Promise<unknown>,
  chunkSize = 25
) {
  for (let i = 0; i < rows.length; i += chunkSize) {
    await insertChunk(rows.slice(i, i + chunkSize));
  }
}

async function runRestore(t: BackupPayload["tables"]) {
  const db = await getDb();

  await db.transaction(async (tx) => {
    // Delete child tables first to satisfy foreign keys cleanly
    await tx.delete(schema.codingSubmissions);
    await tx.delete(schema.mcqSubmissions);
    await tx.delete(schema.scoreOverrides);
    await tx.delete(schema.questionAttempts);
    await tx.delete(schema.proctoringViolations);
    await tx.delete(schema.contestEnrollments);
    await tx.delete(schema.sessions);
    await tx.delete(schema.contests);
    await tx.delete(schema.questions);
    await tx.delete(schema.users);

    if (t.users?.length) {
      await insertInChunks(
        t.users.map((u) => ({ ...u, createdAt: toDate(u.createdAt) })),
        (chunk) => tx.insert(schema.users).values(chunk)
      );
    }
    if (t.sessions?.length) {
      await insertInChunks(
        t.sessions.map((s) => ({
          ...s,
          createdAt: toDate(s.createdAt),
          expiresAt: toDate(s.expiresAt),
        })),
        (chunk) => tx.insert(schema.sessions).values(chunk)
      );
    }
    if (t.questions?.length) {
      await insertInChunks(
        t.questions.map((q) => ({
          ...q,
          ownerId: q.ownerId ?? q.data?.ownerId ?? null,
          isGlobal: q.isGlobal ?? q.data?.isGlobal ?? !q.data?.ownerId,
          createdAt: toDate(q.createdAt),
        })),
        (chunk) => tx.insert(schema.questions).values(chunk)
      );
    }
    if (t.contests?.length) {
      await insertInChunks(
        t.contests.map((c) => ({
          ...c,
          visibility: c.visibility ?? "public",
          inviteToken: c.inviteToken ?? `inv-${c.id}`,
          createdAt: toDate(c.createdAt),
        })),
        (chunk) => tx.insert(schema.contests).values(chunk)
      );
    }
    if (t.contestEnrollments?.length) {
      await insertInChunks(
        t.contestEnrollments.map((e) => ({ ...e, joinedAt: toDate(e.joinedAt) })),
        (chunk) => tx.insert(schema.contestEnrollments).values(chunk)
      );
    }
    if (t.proctoringViolations?.length) {
      await insertInChunks(
        t.proctoringViolations.map((v) => ({ ...v, updatedAt: toDate(v.updatedAt) })),
        (chunk) => tx.insert(schema.proctoringViolations).values(chunk)
      );
    }
    if (t.questionAttempts?.length) {
      await insertInChunks(
        t.questionAttempts.map((a) => ({ ...a, startedAt: toDate(a.startedAt) })),
        (chunk) => tx.insert(schema.questionAttempts).values(chunk)
      );
    }
    if (t.scoreOverrides?.length) {
      await insertInChunks(
        t.scoreOverrides.map((o) => ({ ...o, updatedAt: toDate(o.updatedAt) })),
        (chunk) => tx.insert(schema.scoreOverrides).values(chunk)
      );
    }
    if (t.mcqSubmissions?.length) {
      await insertInChunks(
        t.mcqSubmissions.map((m) => ({ ...m, submittedAt: toDate(m.submittedAt) })),
        (chunk) => tx.insert(schema.mcqSubmissions).values(chunk)
      );
    }
    if (t.codingSubmissions?.length) {
      await insertInChunks(
        t.codingSubmissions.map((c) => ({ ...c, submittedAt: toDate(c.submittedAt) })),
        (chunk) => tx.insert(schema.codingSubmissions).values(chunk)
      );
    }
  });
}

async function main() {
  const inArg = process.argv[2] || "turecode-backup.json";
  const inPath = path.resolve(process.cwd(), inArg);

  const raw = await fs.readFile(inPath, "utf8");
  const payload = JSON.parse(raw) as BackupPayload;
  if (!payload?.tables) {
    throw new Error(`Invalid backup file format in ${inArg}`);
  }

  const t = payload.tables;
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await runRestore(t);
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = msg.includes("ECONNRESET") || msg.includes("Connection terminated");
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      console.warn(`[turecode:db] Transient connection reset during restore (attempt ${attempt}/${maxAttempts}), retrying...`);
      await closeDb().catch(() => undefined);
    }
  }

  console.log(
    `[turecode:db] Restored backup from ${inArg} (` +
      `${t.users?.length ?? 0} users, ${t.questions?.length ?? 0} questions, ${t.contests?.length ?? 0} contests, ` +
      `${t.mcqSubmissions?.length ?? 0} MCQ submissions, ${t.codingSubmissions?.length ?? 0} coding submissions).`
  );

  await closeDb();
}

main().catch(async (err) => {
  console.error("[turecode:db] Restore failed:", err);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
