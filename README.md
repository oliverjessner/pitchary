<p align="center">
  <img src="public/assets/logo.svg" width="112" height="112" alt="Pitchary logo" />
</p>

# Pitchary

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
- [Connect an MCP client](docs/MCP.md) to find and add customers, contacts and services, edit contact details and manage service waiting lists.

## Install

The current download requires an Apple Silicon Mac running macOS 27 or later. Choose German or English in **Settings → General → Language**. Pitchary saves the selection locally. Each invoice keeps its own document language.

### Homebrew

```sh
brew install --cask oliverjessner/tap/pitchary
```

### Download

Download the DMG from the [latest release](https://github.com/oliverjessner/pitchary/releases/latest), open it and drag **Pitchary** into **Applications**.

The app is currently not notarized. If macOS blocks the first launch, allow it under **System Settings → Privacy & Security → Open Anyway**.

## Appearance and language

Choose System, Light or Dark and switch between English and German in **Settings → General**. Pitchary remembers both choices after a restart.

![Light appearance in app settings](src-tauri/screenshots/appearance-light.png)

Open **About Pitchary** in Settings or from the native app menu to view the app version, license and project links in the shared OJ dialog.

![Shared About dialog in the light theme](src-tauri/screenshots/about.png)

## Customers and contacts

Open **Customers** and switch between **Companies** and **People**. Group companies with colored tags. Search contacts by name, company, role or email, then open their contact details, offers and activity history. Each view keeps its own search and filters.

Each customer receives a sequential customer number that you can edit on the customer record, alongside the billing address. Invoice creation takes these details from the selected customer.

![Customer directory with lead and customer status, colored tags, notes and search filters](src-tauri/screenshots/customers.png)

## Services, offers and negotiations

Reuse your services across offers, set a price and billing period for each job, and follow its progress in the pipeline. Record pitches, follow-ups and negotiated prices so you can review how each agreement developed.

Filter services by sales status to find ideas worth pitching again. **Not yet sold** includes services offered to at least two different customers where every offer was rejected or ghosted, including archived offers.

Open **Services → Sales opportunities** to see every active idea without an accepted or completed offer, including ideas you have never pitched. Select an idea to see companies and leads with no previous offer for it, or search for a company to see which ideas you can still pitch there. Archived offers count. Companies on your waiting list come first, followed by those with matching tags. **Prepare offer** opens the offer form with the service and company selected.

Turn on **Offer exclusively** to pitch one customer at a time. Build a waiting list with optional contacts, reorder it or add customers suggested by shared tags. After rejection, you can prepare an offer for the next customer. A ghosted offer needs manual release. Acceptance or completion stops suggestions. Waiting list entries stay out of the pipeline and statistics until you create an offer. Pitchary never sends a pitch automatically.

![Sales pipeline with offers grouped by stage, prices, contact people and time in each stage](src-tauri/screenshots/pipeline.png)

## Create invoices

Create an invoice from a customer, an offer or the invoice list. Combine several offers for the same customer, review net prices and quantities, and save a draft before issuing it. Add your company details, bank account, payment terms and logo in Invoice creation settings.

Pitchary assigns the invoice number when you issue the invoice. Download the PDF and, if selected, the XRechnung XML. The desktop app calculates totals, generates documents and checks XML offline with its built-in Rust validator. You do not need Java or an OpenAI key. Issued documents keep their original details when customer data or settings change. Track payment in the existing invoice view.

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

## Command line

You can query Pitchary from the terminal even when the desktop app is closed. From the repository root, run `npm ci` with Node.js 26. This example lists up to five offers marked as pitched in the default macOS database.

```sh
DB="$HOME/Library/Application Support/com.pitchary.app/pitchary.sqlite"
npm run cli -- --database "$DB" pitchary_list_offers '{"status":"pitched","limit":5}'
```

The [CLI guide](docs/CLI.md) covers all eight read commands, database selection and examples you can try with demo data.

## Development

The [architecture guide](docs/ARCHITECTURE.md) explains how the desktop app starts its local server and how the API, CLI and MCP server access the same records.

After `npm ci`, run `npm run invoice:setup` with rustup installed before running the test suite or using [XML validation](docs/INVOICE_EXPORTS.md) in development. Desktop builds and publishing run this setup automatically. Only the [KoSIT comparison tests](docs/INVOICE_CREATION.md#comparing-xrechnung-validators) need Java 21.

If `npm run test:ui` fails, download `browser-evidence-<attempt>` from the [Quality workflow](.github/workflows/ci.yml) run within seven days. Start with `diagnostics.txt` for the run link, commit, Node and Playwright versions, error types and source locations. The archive also includes the Playwright HTML report, traces and screenshots available from that attempt.

After `npm ci`, run `npm run check:docs` to check local links and images in tracked Markdown files offline. Stage new files with `git add` and match the exact capitalization in Git. The check skips external URLs and heading anchors. Two upstream references are excluded, the Rustdoc symbol `struct@Variant` in the GLib README and the development guide referenced by the XRechnung changelog but absent from its distribution.

For changes limited to `README.md`, `AGENTS.md` or Markdown files directly under `docs/`, CI checks all local documentation links and runs Prettier on the changed files. The Quality Gate requires both checks to pass. Changes to `docs/changelog.md` (release notes), mixed changes, manual runs and unknown change sets trigger the full suite.

Edit [the app logo](public/assets/logo.svg) to update the sidebar, About panel, favicon and README. Run `npm run sync:icons` to regenerate the desktop icons in `src-tauri/icons/` and commit them with the SVG.

## Changelog

See the [changelog](docs/changelog.md) for release notes and changes.

The [release guide](docs/RELEASE.md) covers versioning, DMG builds, GitHub releases and Homebrew updates.

## License

MIT
