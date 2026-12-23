# Pitchary architecture

Pitchary runs a local Node.js backend in both desktop and web mode. Tauri manages the desktop window and backend process. The CLI and MCP server use the same CRM rules directly against SQLite.

## Frontend and backend

[Fastify setup](../src/server/app.js) serves the vanilla JavaScript frontend from `public/` and registers the [HTTP API](API.md) on the same origin. It passes one database connection to the CRM, finance, invoice and settings services.

A request to complete a planned follow-up passes through four steps.

1. The offer view in [`views.js`](../public/js/views.js) disables the button and calls [`api.js`](../public/js/api.js), which sends `POST /api/customer-services/:id/follow-ups/:follow_up_id/complete`.
2. The [route](../src/api/routes.js) validates both IDs and calls `crm.completeFollowUp`. The [CRM](../src/business/crm.js) delegates this operation to [offer management](../src/business/offer-management.js).
3. Inside a transaction, the service checks that the follow-up belongs to the offer. A mismatch returns 404. The service uses the [repository](../src/database/repository.js) to set `completed_at` only once. A repeated request returns the original timestamp.
4. The view renders the saved record. If the request fails, it displays the error and enables the button again.

## Desktop lifecycle

[The Tauri entry point](../src-tauri/src/main.rs) starts the bundled Node runtime with [`desktop.js`](../src/server/desktop.js), pipes stderr to `desktop.log` in the data directory and waits up to 45 seconds for a JSON readiness message on stdout.

Fastify binds to `127.0.0.1` on an OS-assigned port. Rust checks the URL before opening the webview. The initial request exchanges a random launch token for an `HttpOnly`, `SameSite=Strict` cookie and redirects to `/`. In web mode, [`server.js`](../src/server/server.js) listens on `127.0.0.1:3031` by default without the desktop token exchange.

On exit, Rust signals shutdown through stdin. Losing the parent pipe also triggers shutdown. Fastify stops the [invoice processor](../src/business/invoice-processor.js) before draining requests, then closes logo discovery and its database connection. Rust kills the child if it has not exited after five seconds.

## Data and migrations

The desktop database defaults to `~/Library/Application Support/com.pitchary.app/pitchary.sqlite` on macOS. Set `PITCHARY_DATA_DIR` to an absolute directory to relocate it. Web mode uses `data/pitchary.sqlite` under the project root unless `DATABASE_PATH` specifies another file.

[`openDatabase`](../src/database/database.js) enables foreign keys and WAL, checks `PRAGMA user_version` and rejects newer schemas. It applies pending [numbered SQL files](../src/database/migrations) in order. Each migration runs in its own immediate transaction, checks foreign keys and advances the version together with the schema changes. Pitch channel synchronization runs in a separate transaction on every successful open.

## CLI and MCP

Both entry points require an existing file specified by absolute path via `--database` or `DATABASE_PATH`. [The shared opener](../src/mcp/database.js) verifies the schema version and required tables, then installs a SQLite authorizer. Neither entry point migrates the database or starts Fastify.

The [CLI](CLI.md) calls only [tools](../src/mcp/tools.js) marked with `readOnlyHint`. The [MCP server](MCP.md) also permits specific writes. For example, `pitchary_complete_follow_up` calls the same CRM method as the HTTP route. The [MCP stdio transport](../src/mcp/transport.js) attempts to log tool calls, including reads, in `mcp_action_logs`. The CLI bypasses this transport. A logging failure leaves a committed change intact.

## Design decisions

[Planned tasks](../src/database/migrations/019_planned_follow_ups.sql) and contact activities are separate. A date-only reminder keeps its original precision. Completing it neither records a customer contact nor sends an email. The archive preview flags an offer as ineligible while any planned follow-up remains open. The [API tests](../tests/planned-follow-ups-api.test.js) cover ownership checks and repeat completion.
