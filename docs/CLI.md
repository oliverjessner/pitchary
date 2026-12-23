# Pitchary CLI

The CLI queries a local Pitchary database and prints JSON. It exposes the read tools from [Pitchary MCP](MCP.md). You can run it without starting the desktop app, web server or MCP server.

## Getting started

Use the Node.js version in [.node-version](../.node-version). Run these commands from the repository root. Help and version work without a database.

```sh
npm ci
npm run cli -- --help
npm run cli -- --version
```

## Choose a database

All queries, including `list`, require an existing Pitchary database. The CLI has no default path. Set `DB` to the absolute path of the file you want to query. For a standard macOS desktop installation, use the following commands.

```sh
DB="$HOME/Library/Application Support/com.pitchary.app/pitchary.sqlite"
npm run cli -- --database "$DB" list
```

If you started the desktop app with a custom `PITCHARY_DATA_DIR`, use the `pitchary.sqlite` file in that directory. The development server normally uses `$PWD/data/pitchary.sqlite` when run from the repository root. These files can contain different records.

`DB` is a shell variable used in these examples. The CLI accepts `--database` or the environment variable `DATABASE_PATH`. The flag takes precedence. For scripts, run Node directly to keep npm messages out of the JSON output.

```sh
DATABASE_PATH="$DB" node scripts/cli.mjs list
```

## Try it with demo data

To try the examples without using your own records, run this block in the same terminal. It points `DB` at a new temporary file and uses the separate seed command to create sample records. The CLI itself never creates a database or migrates its schema.

```sh
demo_dir="$(mktemp -d)" &&
  DB="$demo_dir/pitchary.sqlite" &&
  DATABASE_PATH="$DB" npm run seed
```

Pass the tool name followed by one optional JSON object. Single quotes keep the JSON together in Bash and Zsh. Omit the object to use `{}`.

```sh
npm run cli -- --database "$DB" pitchary_list_customers '{"search":"Studio Nord"}'
npm run cli -- --database "$DB" pitchary_list_offers '{"title":"Audit","status":"pitched"}'
```

The second query finds the **Technischer Audit** pitch for **Atlas Digital**. Use the offer's `items[0].id` to read its history and `items[0].service_id` to inspect the service's waiting list. These IDs come from the demo database.

```sh
npm run cli -- --database "$DB" pitchary_get_offer '{"offer_id":"b7a43e76-ffbb-4051-bfc0-b63719801447"}'
npm run cli -- --database "$DB" pitchary_get_service_outreach '{"service_id":"947cec18-5682-460a-8946-25b482167b37"}'
```

## Read commands

`list` returns an array of tool definitions. Check each tool's `inputSchema` for accepted fields and values.

| Tool                             | What it returns                                                       | Filters or required ID                                   |
| -------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------- |
| `pitchary_list_customers`        | Customers and leads                                                   | `search`, `tag_ids`, `archived`                          |
| `pitchary_list_persons`          | Contacts                                                              | `customer_id`, `search`, `tag_ids`, `archived`           |
| `pitchary_list_services`         | Services and sales status                                             | `sales_status`, `search`, `tag_ids`, `archived`          |
| `pitchary_list_tags`             | Tags and their IDs                                                    | Pagination only                                          |
| `pitchary_list_offers`           | Offers with customer and service IDs                                  | `customer_id`, `customer`, `title`, `status`, `archived` |
| `pitchary_get_offer`             | One offer with activities, status history and planned follow-ups      | `offer_id` required                                      |
| `pitchary_get_service_outreach`  | Waiting list, suggestions and blockers                                | `service_id` required                                    |
| `pitchary_preview_offer_archive` | Archive eligibility and exclusion reasons without changing any offers | Same filters as `pitchary_list_offers`                   |

List tools and the archive preview return `items`, `total`, `limit`, `offset` and `next_offset`. Pages start at offset 0 with 50 results by default. Set `limit` to 1–100 and pass `next_offset` as the next request's `offset` until it is `null`. Both `get` tools return a single `record`.

Tools with an `archived` filter return active records by default. Pass `'{"archived":true}'` to select only archived records. Without a `status` filter, `pitchary_preview_offer_archive` checks only `done`, `ghosted` and `rejected` offers. A preview can include offers that are ineligible for archiving. Check each item's `eligible` and `exclusions` fields.

## Troubleshooting

- **Missing file or schema mismatch.** Check the absolute path and open the database with the matching Pitchary app first.
- **Unknown or non-read-only tool.** Run `list` to see the available names. The CLI rejects write operations, including archiving offers.
- **Invalid arguments.** Check the exit status before processing output. Tool validation errors return an `error` object and exit code 1. Malformed JSON or an invalid database path can produce an error on standard error instead.

## Other repository commands

Install the pinned version of `oli-designsystem` (1.1.0) and synchronize local assets as described in [vendor/README.md](../vendor/README.md).

```sh
npm run update:designsystem
```

Start the MCP server with an existing database. For client configuration, use the direct Node entry point in [MCP.md](MCP.md) to keep npm messages out of the stdio protocol.

```sh
npm run mcp -- --database "$DB"
```

Preview generated files before running cleanup. A successful `npm run publish` also runs cleanup. See [CLEANUP.md](CLEANUP.md) for affected paths and failure handling.

```sh
npm run cleanup -- --dry-run
npm run cleanup
```

Run the formatting, unit, native and browser checks.

```sh
npm run format:check
npm test
npm run test:ui
```
