import crypto from "node:crypto";
import { serve } from "@hono/node-server";
import { createMcpHandler } from "@modelcontextprotocol/server";
import "dotenv/config";
import { Hono } from "hono";
import { createLiga1McpServer } from "./server.js";

const port = Number(process.env.MCP_PORT || 3005);

const handler = createMcpHandler(() => createLiga1McpServer());

const app = new Hono();

function isValidMcpKey(provided: string | undefined): boolean {
  const expected = (process.env.MCP_API_KEY || "").trim();
  if (!expected) return false;
  if (!provided) return false;
  const a = Buffer.from(provided.trim());
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.all("/mcp", (c) => {
  const authHeader = c.req.header("authorization") || "";
  const bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : undefined;
  const headerKey = bearer || c.req.header("x-mcp-api-key") || c.req.header("x-api-key");
  if (!isValidMcpKey(headerKey)) {
    return c.json(
      { error: "Unauthorized. Valid MCP_API_KEY required via Authorization: Bearer <key>." },
      401,
    );
  }
  return handler.fetch(c.req.raw);
});

const httpServer = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`liga1-intelligence-mcp HTTP server listening on http://localhost:${info.port}/mcp`);
});

process.on("SIGINT", async () => {
  await handler.close();
  httpServer.close();
  process.exit(0);
});
