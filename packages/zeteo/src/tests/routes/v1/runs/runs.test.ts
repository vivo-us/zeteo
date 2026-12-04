// @module-tag int
// @module-tag platform
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE_URL, fetchJson } from "../../../support/http.js";
import { removeSources } from "../../../support/sources.js";
import { sharedToken } from "../../../support/callers.js";
import { prisma } from "../../../../utils/db/prisma.js";
import { ENGINES } from "../../../support/engines.js";
import { randomUUID } from "crypto";
import {
  DATA_READ,
  RUNS_READ,
} from "../../../../definitions/tereoDeclaration.js";
import {
  grantTo,
  newQueryUser,
  postQuery,
  removeRunsOf,
  runsOf,
  seedQuerySource,
  type SeededSource,
} from "../../../support/queries.js";

const list = async (query: Record<string, string> = {}, token?: string) =>
  fetchJson(
    "GET",
    `${BASE_URL}/v1/runs?${new URLSearchParams(
      Object.entries(query).map(([k, v]) => [
        ["limit", "cursor", "sort", "sortDir", "includeTotal"].includes(k)
          ? k
          : `filter[${k}]`,
        v,
      ])
    ).toString()}`,
    token ?? (await sharedToken([RUNS_READ]))
  );

describe("GET /v1/runs", () => {
  let source: SeededSource;
  let user: Awaited<ReturnType<typeof newQueryUser>>;
  let other: Awaited<ReturnType<typeof newQueryUser>>;
  /** Run ids in the order they were made. */
  const made: string[] = [];
  let refusedOther: string;

  beforeAll(async () => {
    user = await newQueryUser();
    other = await newQueryUser();
    source = await seedQuerySource(ENGINES[0]!);
    await grantTo(user.principal, source.tables.accounts!, "all");
    await grantTo(other.principal, source.tables.accounts!, "all");
    for (let i = 0; i < 3; i++) {
      const res = await postQuery(user.token, {
        source: source.slug,
        from: "accounts",
        select: ["id"],
      });
      expect(res.status).toBe(200);
      made.push(res.body.runId as string);
    }
    expect(
      (
        await postQuery(other.token, {
          source: source.slug,
          from: "accounts",
          select: ["nope"],
        })
      ).status
    ).toBe(422);
    const [run] = await runsOf([other.id]);
    refusedOther = run!.id;
  });
  afterAll(async () => {
    await removeRunsOf([user.id, other.id]);
    await removeSources([source.id]);
  });

  it("lists a user's runs newest first, as views", async () => {
    const res = await list({ userId: user.id });
    expect(res.status).toBe(200);
    expect(res.body.data.map((r: { id: string }) => r.id)).toEqual(
      [...made].reverse()
    );
    expect(res.body.nextCursor).toBeNull();
    expect(res.body.data[0]).toEqual({
      id: made[2],
      userId: user.id,
      sourceId: source.id,
      entryPoint: "api",
      query: { source: source.slug, from: "accounts", select: ["id"] },
      durationMs: expect.any(Number),
      rowCount: 2,
      outcome: "ok",
      errorCode: null,
      truncated: false,
      createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
    });
  });

  it("pages with a cursor", async () => {
    const first = await list({ userId: user.id, limit: "2" });
    expect(first.body.data.map((r: { id: string }) => r.id)).toEqual([
      made[2],
      made[1],
    ]);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await list({
      userId: user.id,
      limit: "2",
      cursor: first.body.nextCursor,
    });
    expect(second.body.data.map((r: { id: string }) => r.id)).toEqual([
      made[0],
    ]);
    expect(second.body.nextCursor).toBeNull();
  });

  it("filters by source and outcome", async () => {
    const bySource = await list({ sourceId: source.id });
    expect(bySource.body.data.map((r: { id: string }) => r.id)).toEqual([
      refusedOther,
      ...[...made].reverse(),
    ]);
    const refused = await list({ sourceId: source.id, outcome: "refused" });
    expect(refused.body.data).toEqual([
      expect.objectContaining({
        id: refusedOther,
        userId: other.id,
        outcome: "refused",
        errorCode: "not_found_or_not_accessible",
        rowCount: null,
      }),
    ]);
    expect((await list({ userId: randomUUID() })).body.data).toEqual([]);
  });

  it("lists an export still running under the running filter", async () => {
    const running = await newQueryUser();
    const row = await prisma.queryRun.create({
      data: {
        userId: running.id,
        sourceId: source.id,
        entryPoint: "export",
        query: { source: source.slug, from: "accounts", select: ["id"] },
        durationMs: 0,
        outcome: "running",
      },
    });
    try {
      const res = await list({ userId: running.id, outcome: "running" });
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([
        expect.objectContaining({
          id: row.id,
          entryPoint: "export",
          outcome: "running",
          rowCount: null,
        }),
      ]);
    } finally {
      await removeRunsOf([running.id]);
    }
  });

  it("attaches the saved query to a run of one, whoever it is shared with", async () => {
    const owner = await newQueryUser();
    const query = { source: source.slug, from: "accounts", select: ["id"] };
    const saved = await prisma.savedQuery.create({
      data: {
        ownerId: owner.id,
        createdBy: owner.id,
        updatedBy: owner.id,
        sourceId: source.id,
        name: `admin view ${randomUUID().slice(0, 8)}`,
        query,
      },
    });
    const run = await prisma.queryRun.create({
      data: {
        userId: owner.id,
        sourceId: source.id,
        savedQueryId: saved.id,
        entryPoint: "api",
        query,
        durationMs: 1,
        outcome: "ok",
      },
    });
    try {
      const res = await list({ userId: owner.id });
      expect(res.body.data).toEqual([
        expect.objectContaining({
          id: run.id,
          savedQuery: { id: saved.id, name: saved.name },
        }),
      ]);
      const plain = await list({ userId: user.id });
      expect(plain.body.data[0]).not.toHaveProperty("savedQuery");
    } finally {
      await removeRunsOf([owner.id]);
      await prisma.savedQuery.delete({ where: { id: saved.id } });
    }
  });

  it("refuses a bad filter or cursor with 400 invalid_request", async () => {
    const bad: Record<string, string>[] = [
      { outcome: "maybe" },
      { userId: "not-a-uuid" },
      { limit: "0" },
      { limit: "201" },
      { includeTotal: "true" },
      { sort: "outcome" },
    ];
    for (const query of bad) {
      const res = await list(query);
      expect(res.status, JSON.stringify(query)).toBe(400);
      expect(res.body.error).toBe("invalid_request");
    }
    const cursor = await list({ cursor: "!!" });
    expect(cursor.status).toBe(400);
    expect(cursor.body.error).toBe("invalid_cursor");
  });

  it("needs zeteo.runs.read", async () => {
    expect((await list({}, await sharedToken([DATA_READ]))).status).toBe(403);
    expect((await list({}, await sharedToken([]))).status).toBe(403);
    const res = await fetchJson("GET", `${BASE_URL}/v1/runs`, null);
    expect(res.status).toBe(401);
  });
});
