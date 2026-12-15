<p align="center">
  <img src="src-tauri/icons/128x128.png" alt="Pitchary app icon" width="128" height="128">
</p>

# Pitchary 🧮

[![Dependabot Updates](https://github.com/oliverjessner/pitchary/actions/workflows/dependabot/dependabot-updates/badge.svg)](https://github.com/oliverjessner/pitchary/actions/workflows/dependabot/dependabot-updates) [![CI](https://github.com/oliverjessner/pitchary/actions/workflows/ci.yml/badge.svg)](https://github.com/oliverjessner/pitchary/actions/workflows/ci.yml)

Pitchary is a personal CRM for customers, sales and invoices on macOS.
It brings contact history, ongoing offers and payment tracking into one place.
Your records are stored locally on your Mac.

![Pitchary dashboard showing income, expenses, overdue invoices and recent offers](src-tauri/screenshots/dashboard.png)

Add your customers and contacts, define your services and create an offer for each potential job. Record pitches, conversations and price changes as the work progresses. Import your invoice PDFs and check the dashboard to see outstanding payments alongside your sales results.

## What it does

- Manage leads, customers and contacts with searchable tags and sortable lists.
- Define reusable services and track offered and agreed prices for each job.
- Follow offers from the first pitch to acceptance, completion or rejection.
- Keep a history of conversations, status changes and price negotiations.
- Create outgoing invoices from offers or free line items, with PDF and optional XRechnung XML.
- Import invoice PDFs, read scanned text locally with OCR and optionally recognize expense invoice details with AI.
- Monitor the expense invoice folder and track open, paid and overdue invoices.
- Review income, expenses, customer revenue and sales win rates.
- [Connect an MCP client](docs/MCP.md) to find and add customers, contacts and services, and edit people's contact details.

## Install

The current download requires an Apple Silicon Mac running macOS 27 or later. Choose German or English in **Settings → General → Language**. Pitchary saves the selection locally. Each invoice keeps its own document language.

### Homebrew

```sh
brew install --cask oliverjessner/tap/pitchary
```

### Download

Download the DMG from the [latest release](https://github.com/oliverjessner/pitchary/releases/latest), open it and drag **Pitchary** into **Applications**.

The app is currently not notarized. If macOS blocks the first launch, allow it under **System Settings → Privacy & Security → Open Anyway**.

## Light and dark appearance

Choose your theme in **Settings → General → Appearance**, or follow your system preference. Your selection stays in place after restarting the app.

![Light appearance with the shared theme toggle in app settings](src-tauri/screenshots/appearance-light.png)

Open **About Pitchary** in Settings or from the native app menu to view the app version, license and project links in the shared OJ dialog.

![Shared About dialog in the light theme](src-tauri/screenshots/about.png)

## Customers and contacts

Keep company details, contact people and notes together, and group companies with colored tags. Search contacts by name, company, role or email, then open their contact details, offers and activity history.

Each customer receives a sequential customer number that you can edit on the customer record, alongside the billing address. Invoice creation takes these details from the selected customer.

![Customer directory with lead and customer status, colored tags, notes and search filters](src-tauri/screenshots/customers.png)

## Services, offers and negotiations

Reuse your services across offers, set a price and billing period for each job, and follow its progress in the pipeline. Record pitches, follow-ups and negotiated prices so you can review how each agreement developed.

![Sales pipeline with offers grouped by stage, prices, contact people and time in each stage](src-tauri/screenshots/pipeline.png)

## Create invoices

Create an invoice from a customer, an offer or the invoice list. Combine several offers for the same customer, review net prices and quantities, and save a draft before issuing it. Add your company details, bank account, payment terms and logo in Invoice creation settings.

The invoice number is assigned when you issue the invoice. Download its PDF and optionally a locally validated XRechnung XML; issued documents retain their original details when customer data or settings change. Calculation and PDF/XML generation run locally without an OpenAI key. Track payment in the existing invoice view.

## Invoice imports and payment tracking

Import income and expense invoice PDFs, review their details and mark them as paid. Text extraction and OCR run locally. Income invoices stay local and their details are entered manually. Optional recognition sends extracted expense invoice text to OpenAI through the provider you choose. Customer details are maintained manually in the customer profile.

![Income invoices with dates, customers, amounts, payment controls and links to the original PDFs](src-tauri/screenshots/invoices.png)

## Expense folder imports

Choose an expense folder in **Settings → Outgoing invoice**. Pitchary scans its PDFs on startup and when files change. You can also start a scan from Settings or the expenses list.

Select **OpenAI API** (default) to use the key and model configured in Pitchary. Select **Codex CLI** to use an installed Codex CLI and its default model. Run `codex login` in your terminal, check the installation and sign-in in Pitchary, then save. Both options require internet access for recognition. The CLI check runs locally. Pitchary keeps the API settings when switching and never switches providers automatically.

Invoices issued in Pitchary appear directly in income from the local database. Pitchary ignores previously configured income folders and keeps existing invoices and saved PDFs.

## Customer revenue and expenses

See which customers account for your invoice revenue and which suppliers account for your largest expenses in a selected year. Search the customer list to review invoice totals and the date of the latest invoice.

![Revenue overview with top customers, largest expenses and customer invoice totals](src-tauri/screenshots/finance-customers.png)

## Who it is for

- Freelancers managing their own clients, offers and invoices.
- Independent consultants tracking pitches and price negotiations.
- Solo service business owners reviewing customer revenue and expenses.

## Development

Use Node.js **26.11.1** (`.node-version`) and Rust **1.94.0**
(`rust-toolchain.toml`), then run `npm ci`. Install the browser test dependencies
once with `npm run test:ui:install`; missing browsers cause the UI checks to fail.

| Command                        | Purpose                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------ |
| `npm run dev`                  | Start the desktop app; `desktop:dev` remains available.                                    |
| `npm run dev:web`              | Start the web server with watch mode; this was previously `dev`. `dev:server` is an alias. |
| `npm run build`                | Create the existing desktop release package; `desktop:build` remains available.            |
| `npm run cleanup`              | Remove generated files. [Preview and release safeguards](docs/cleanup.md)                  |
| `npm run cleanup -- --dry-run` | Preview removals and file sizes.                                                           |
| `npm run cleanup -- --help`    | Show cleanup options.                                                                      |
| `npm run build:check`          | Compile and link the native app without packaging, signing or publishing.                  |
| `npm run check:fast`           | Run static checks including Clippy, then Node unit tests.                                  |
| `npm test`                     | Run Node and Rust tests (`test:unit` and `test:rust`).                                     |
| `npm run test:ui`              | Run the complete Chromium and WebKit browser suite.                                        |
| `npm run check`                | Run static checks, Node and Rust tests, then browser tests.                                |
| `npm run screenshots`          | Generate the existing screenshots from isolated demo data.                                 |

The shared template commands include these maintenance tasks.

- `npm run lint` and `npm run format:check` check JavaScript and Rust. Use `npm run format` to apply formatting.
- `npm run sync:version`, `npm run sync:design-system` and `npm run sync:icons` synchronize project resources.
- `npm run screenshots:install` prepares the browser. `npm run screenshots:list` lists the files from the last capture without changing images.
- `npm run cleanup:dry-run` previews removals. `npm run clean` is an alias for `npm run cleanup`.
- `npm run test:publish` runs release regression tests. `npm run publish:dry-run` shows the local release plan without building or uploading.
- `npm run publish:resume` and `npm run publish:brew` only retry the Homebrew step for an existing GitHub release. Both can push to the tap.

Use `npm run --silent mcp` for stdio. Run `npm run cli -- --database /absolute/path/pitchary.sqlite list` to list the read-only tools available from the CLI.

Desktop development and release packaging require an Apple Silicon Mac, Xcode
Command Line Tools, and Homebrew PDF/OCR tools (`brew install poppler tesseract
tesseract-lang`). Native checks need the platform's Tauri build dependencies;
CI runs them on macOS. They use a temporary Node runtime fixture for the existing
backend tests and leave the release runtime, icons and source versions alone.
Browser checks use isolated test databases. `check` and `build:check` do not create
installers or publish releases; the existing `publish` command is separate.

See [local commands](docs/CLI.md) for the application-specific maintenance tools.

### Translations

The browser and Node share i18next through `public/js/translate.js`. The local
server serves the installed ES module at `/vendor/i18next.js`. All translations
work offline, including those in the desktop app.

Use `t()` from `public/js/i18n.js` for interface text. Add matching German and
English keys in `public/js/locales/messages.js`. Use `_one` and `_other` for
plural forms and pass a numeric `count`. Existing German text keys and
`{name}` placeholders still work. Invoice PDF labels live in the separate
`pdf` namespace in `public/js/locales/pdf.js`.

## Changelog

See the [changelog](docs/changelog.md) for release notes and changes.

## License

MIT
