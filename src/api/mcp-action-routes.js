import { listMCPActionLogs } from "../database/mcp-action-logs.js";

export function registerMCPActionAPI(app, db) {
  app.get(
    "/api/mcp-actions",
    {
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: {
            status: {
              type: "string",
              enum: ["success", "partial", "error", "noop"],
            },
            operation: { type: "string", enum: ["read", "write", "unknown"] },
            limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
            offset: {
              type: "integer",
              minimum: 0,
              maximum: 1000000,
              default: 0,
            },
          },
        },
      },
    },
    (request) => listMCPActionLogs(db, request.query),
  );
}
