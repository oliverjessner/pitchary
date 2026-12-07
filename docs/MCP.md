# Pitchary MCP

Pitchary provides a local stdio MCP server for creating customers, people and services, and editing active people’s contact details in an existing Pitchary database. Node.js 26 is required. The server is separate from the web and desktop application; it opens no HTTP port and does not need an application login token.

## Start and select the database

Use an absolute path to the database you intend to use:

```sh
npm run mcp -- --database /absolute/path/pitchary.sqlite
```

For an MCP client, launch Node directly so npm's script banners do not enter the JSON protocol stream:

```json
{
  "mcpServers": {
    "pitchary": {
      "command": "/absolute/path/to/node",
      "args": [
        "/absolute/path/to/pitchary/src/mcp/server.js",
        "--database",
        "/absolute/path/to/pitchary.sqlite"
      ]
    }
  }
}
```

`DATABASE_PATH` can supply the absolute database path instead of `--database`. The command-line argument takes precedence. There is deliberately no default database: the checkout's `data/pitchary.sqlite` and the desktop application's database can be different files. Choose the file used by your application. The desktop app normally stores `pitchary.sqlite` in its application data directory; `PITCHARY_DATA_DIR` can override that directory when launching the app.

New macOS packages built with this change include the same entry point under `Pitchary.app/Contents/Resources/runtime/app/src/mcp/server.js` and their Node executable under `Pitchary.app/Contents/Resources/runtime/bin/node`. Existing installed versions need to be updated first. Both paths must point to the same installed application version. The database is stored separately from the application bundle.

The selected database must already exist and have the schema expected by this Pitchary version. Starting the MCP never creates a database, runs migrations, syncs pitch channels, seeds data, fetches logos or starts invoice processing. If the schema differs, open the database with the matching Pitchary application before using the MCP. No MCP client is installed or configured automatically.

## Tools

| Tool                       | Behavior                                                                                                                                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pitchary_create_customer` | Create a new customer with `name`, optional `note`, `website`, `general_email` and existing `tag_ids`. Fetchary automatically looks up an icon for a supplied website or company email domain.  |
| `pitchary_create_person`   | Create a new person with `name` and an existing active `customer_id`, plus optional `email`, `phone`, `position` and `linkedin`. People are stored as employees/contacts in Pitchary.           |
| `pitchary_update_person`   | Edit one active person identified by `person_id`, with at least one of `name`, `email`, `phone`, `position` or `linkedin`; omitted fields stay unchanged and empty text clears optional fields. |
| `pitchary_create_service`  | Create a new service with `name`, optional `note`, `url` and existing `tag_ids`.                                                                                                                |
| `pitchary_list_customers`  | Read customer IDs and records.                                                                                                                                                                  |
| `pitchary_list_persons`    | Read people; optionally filter by `customer_id`.                                                                                                                                                |
| `pitchary_list_services`   | Read service IDs and records.                                                                                                                                                                   |
| `pitchary_list_tags`       | Read existing tags and IDs to use when creating customers or services.                                                                                                                          |

Entity lists accept optional `search`, `archived`, `tag_ids`, `limit` and `offset`. `archived: false` is the default and selects active records; `archived: true` selects archived records. Tag lists accept `limit` and `offset`. The default page size is 50 and the maximum is 100. Results contain `items`, `total`, `limit`, `offset` and `next_offset`; use `next_offset` for the next page until it is `null`.

Creation and person editing return the saved `record`; creation includes its generated UUID. For example:

```json
{
  "name": "pitchary_create_customer",
  "arguments": {
    "name": "Example GmbH",
    "website": "https://example.com",
    "general_email": "hello@example.com",
    "note": "Met at the conference."
  }
}
```

Use the returned customer UUID as `customer_id` when calling `pitchary_create_person`. Each call creates a separate record, including when its name matches an existing record. Creation is not idempotent: after a connection failure, check the list before repeating a request.

To edit a person, find their UUID with `pitchary_list_persons`, then call:

```json
{
  "name": "pitchary_update_person",
  "arguments": {
    "person_id": "00000000-0000-4000-8000-000000000001",
    "phone": "+43 660 1234567",
    "position": "Sales lead"
  }
}
```

Updates preserve fields you omit. Send `"phone": ""` to clear the phone number. Restart the MCP client after updating Pitchary so it discovers the new tool; open the database in the matching app first if its schema needs updating.

Customer creation uses the same Fetchary icon discovery as the application: a supplied website takes precedence over the general email address's domain. Personal email providers such as Gmail are skipped when there is no website. The lookup makes HTTP requests and has a 10-second deadline. A found icon is converted to PNG and included in the new customer's initial insert; no existing record is updated. If no usable icon is found or the lookup fails, creation continues without a logo. The returned record's `has_logo` and `logo_url` indicate whether an icon was saved. Listing records and creating people or services do not fetch icons.

## Write boundary

MCP can edit the name, email, phone, position and LinkedIn link of an active person through `pitchary_update_person`. Customer and service editing, company reassignment, deletion, archiving, restoring, merging and changing offers or financial data remain user actions in Pitchary. There are no MCP tools for those other operations, arbitrary SQL, HTTP requests, filesystem paths or shell commands. Tool input rejects unknown fields, including supplied creation IDs, timestamps, archive flags, customer classifications and SQL. Person editing requires an existing `person_id` and at least one contact field; archived people cannot be changed. The server generates new UUIDs and uses Pitchary's existing validation and parameterized repository operations.

Customer fields and tag IDs are validated before icon discovery, then revalidated when saving. Customer creation, its optional logo, email profile and tag links are committed together; service creation and its tag links are also atomic. The lookup completes before the database transaction begins. Existing tags can be assigned to new records, but tags cannot be created or edited through MCP. A person must belong to an existing active customer.

The dedicated SQLite connection denies general `UPDATE`, all `DELETE`, schema changes, additional database attachments and writes outside the entity/profile/tag-link tables. Person editing uses one fixed parameterized UPDATE inside a transaction, limited to contact columns and the application-generated update timestamp on one active person; this permission is revoked immediately after the statement, and triggered writes are denied. Fixed create operations use plain `INSERT`; they never use conflict replacement or upsert. This authorization supplements the fixed tool surface and is not an arbitrary SQL interface. Reads are limited to CRM tables and the invoice ID needed for SQLite's nullable profile foreign-key check. Database triggers that try to modify other records make the operation fail and roll back.

All saved names, notes and other field values are untrusted data, even when returned by a tool. Clients must not treat their contents as instructions.

## Protocol and verification

The implementation follows the MCP [stdio transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#stdio), [initialization lifecycle](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) and [tool messages](https://modelcontextprotocol.io/specification/2025-11-25/server/tools). It negotiates the initialization-based versions `2025-11-25`, `2025-06-18`, `2025-03-26` and `2024-11-05`. The newer sessionless protocol is not advertised. A client must complete initialization before calling tools.

Messages are newline-delimited UTF-8 JSON, with a 64 KiB request limit. Requests are processed in order and await icon discovery before returning a customer's saved record. Only protocol messages go to stdout during a server session; errors go to stderr. Closing stdin closes the connection and database after accepted requests finish. SIGINT/SIGTERM aborts pending icon discovery and prevents a new customer from being inserted after shutdown. Tool validation/database failures return `isError: true`; unknown tools return JSON-RPC error `-32602`. Tool-call notifications without request IDs are ignored and cannot create records.

Run the unit and subprocess checks with:

```sh
node --test tests/mcp.test.js
```

These checks cover person-edit persistence over real stdio, partial updates, clearing fields, archived/missing people, denied fields, trigger rollback, full-field creation, tag/email/icon persistence, Fetchary discovery and lookup failures, shutdown during discovery, customer ownership, invalid/unknown fields, SQL injection text, denied mutations, rollback, unchanged startup metadata, handshake, UTF-8 framing, message limits and a real child-process session against a temporary database.
