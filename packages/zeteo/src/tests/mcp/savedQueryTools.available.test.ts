// @module-tag int
// @module-tag platform
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DATA_READ,
  MCP_READ,
} from "../../definitions/tereoDeclaration.js";
import { createOrganization } from "../support/tereo.js";
import { orgHuman } from "../support/orgCallers.js";
import { removeSources } from "../support/sources.js";
import { grantTo } from "../support/queries.js";
import { ENGINES } from "../support/engines.js";
import {
  savedQueriesCall,
  savedQueryOf,
} from "../support/savedQueries.js";
import {
  removeRunsOf,
  seedQuerySource,
  type SeededSource,
} from "../support/queries.js";
import {
  callTool,
  connectMcp,
  type McpSession,
} from "../support/mcp.js";

describe("MCP list_saved_queries scope available", () => {
  let source: SeededSource;
  let session: McpSession;
  const ids: string[] = [];

  beforeAll(async () => {
    source = await seedQuerySource(ENGINES[0]!, {}, "mcpavail");
  });
  afterAll(async () => {
    await session?.close();
    await removeRunsOf(ids);
    await removeSources([source.id]);
  });

  it("lists another user's available saved query", async () => {
    // Owner and viewer sign in to the same organization, as the original test's tokens did.
    const org = await createOrganization();
    const owner = await orgHuman(org.id, [DATA_READ], "connector");
    const viewer = await orgHuman(org.id, [MCP_READ, DATA_READ], "connector");
    for (const who of [owner, viewer]) {
      await grantTo(
        { type: "user", id: who.userId },
        source.tables.orders!,
        ["id", "status"]
      );
    }
    ids.push(owner.userId, viewer.userId);
    const ownerToken = owner.token;
    const id = await savedQueryOf(ownerToken, source);
    await savedQueriesCall("PATCH", `/${id}`, ownerToken, {
      availableForDashboards: true,
    });
    session = await connectMcp(viewer.token);
    const res = await callTool(session.client, "list_saved_queries", {
      scope: "available",
    });
    expect(res.isError, res.text).toBe(false);
    const listed = JSON.parse(res.text).savedQueries as Array<{ id: string }>;
    expect(listed.some((s) => s.id === id)).toBe(true);
  });
});
