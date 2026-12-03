// @module-tag int
// @module-tag platform
import { DATA_READ, MCP_READ } from "../../definitions/tereoDeclaration.js";
import { MCP_INSTRUCTIONS } from "../../mcp/instructions.js";
import { connectMcp, mcpToken } from "../support/mcp.js";
import { describe, expect, it } from "vitest";
import {
  instructionsWith,
  sourcesSection,
} from "../../mcp/callerInstructions.js";

describe("MCP server instructions", () => {
  it("are sent at initialize as MCP_INSTRUCTIONS with the caller's sources", async () => {
    const session = await connectMcp(await mcpToken([MCP_READ, DATA_READ]));
    try {
      expect(session.client.getInstructions()).toBe(
        instructionsWith(sourcesSection([]))
      );
    } finally {
      await session.close();
    }
  });

  it("are MCP_INSTRUCTIONS alone for a caller without zeteo.data.read", async () => {
    const session = await connectMcp(await mcpToken([MCP_READ]));
    try {
      expect(session.client.getInstructions()).toBe(MCP_INSTRUCTIONS);
    } finally {
      await session.close();
    }
  });
});
