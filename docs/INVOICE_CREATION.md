# Invoice creation

Open **Invoices → Revenue → New invoice**, **Customer → Create invoice**, or **Offer → Create invoice**. Combine several accepted/completed offers for one customer and currency, or add free positions. Offer prices are suggestions for net unit prices: check quantities and the service period explicitly. Invoicing never advances the pipeline status.

Outgoing invoice creation uses local CRM/SQLite data throughout: drafts, calculations, numbering, previews, PDFs and XML never use OpenAI. Imported revenue PDFs are also read locally with text extraction/OCR and completed manually. Optional OpenAI recognition is restricted to imported payable expense invoices. Customer billing profiles are maintained manually; the former AI enrichment action is unavailable.

Before the first invoice, enter your company name, email, structured issuer address and country under **Settings → Company**. You can also add a logo. The existing free-form company address remains available there. Under **Settings → Invoice creation**, configure bank details, payment terms, explicit tax treatment and number prefix/width/next counter. Each tab saves its own form. Edit the customer's billing address, tax/electronic details and customer number in the customer entry. Customer numbers are assigned automatically as `K-00001`, `K-00002`, etc.; they remain editable and must be unique. Existing nonempty customer numbers are preserved.

Selecting a customer fixes its recipient data in the invoice editor. Recipient name, billing address, customer number and electronic addresses are displayed read-only and are taken from the canonical customer/profile records by the backend. Use Edit to update the customer record without leaving the invoice. Expand More recipient details for electronic addresses and other identifiers. Missing required fields are shown for the selected tax treatment and invoice format. On wide screens a 320 px sidebar keeps totals and invoice actions in view. On smaller screens the summary follows the editor and position fields wrap into labeled groups. Edit each line in the table. Tab moves between fields and Enter in an input inserts the next line. Drag the handle to reorder lines or use the menu to duplicate, move or remove them. For exempt lines, enter the shared reason for tax exemption under **Notes**. Changing a net line total adjusts its unit price to at most four decimal places. The editor flags amounts that cannot be represented to the cent. New invoices use only a service period with a start and end date; use the same date in both fields for a single day. Existing issued documents keep their original service-date representation and stored bytes.

The structured address is used consistently for display and export when a street is available. The preserved free-form address remains a fallback and can still be maintained on the customer record.

Drafts live outside `finance_invoices`. They consume no number, do not affect financial summaries and do not promote leads to customers. Save, reopen, preview or delete them in the revenue invoice list. Preview saves the current draft and opens its PDF in a new window. Previews show a draft mark on each page; their number is a nonbinding preview.

## Finalization and persistence

In **Settings → Invoice creation → PDF storage**, click **Choose location** to select a writable folder in the desktop app. In a browser, enter the absolute path or a path starting with `~/`. Save the invoice settings to apply your choice. Use **Clear selection** and save to keep PDFs only in Pitchary.

Issued PDF downloads and folder copies use the invoice number, recipient name at issue and invoice date, for example `R-00001_Golem_Media_GmbH_2026-12-30.pdf`. Spaces become underscores. A numeric suffix on the new copy preserves existing files. A write failure leaves the draft and counter unchanged. Previews never write to this folder.

Documents are generated before the synchronous SQLite commit. The commit checks the draft version, issuer and recipient data and number availability, inserts exactly one regular revenue invoice, freezes the snapshot and validation report, and advances the counter together. Concurrent number allocation retries; changed draft, customer or issuer content rejects a stale request. Repeating finalization returns the same document. Existing effective imported revenue numbers are skipped; payable numbering keeps its existing behavior.

Issued PDF/XML bytes are stored in SQLite and reused. The frozen snapshot includes issuer, recipient, contact, bank, logo, language, lines, tax groups, service dates and terms. Later CRM/settings changes never regenerate it. Only payment status and payment date remain editable. Imported invoices retain their correction workflow.

Open an issued invoice, choose **Delete invoice** and confirm to permanently remove it from Pitchary. This removes its revenue entry, payment information, lines, stored PDF, XML and validation report together. The customer, offers, external files and next invoice number stay unchanged. Pitchary retains a PDF hash so the expense folder scan skips identical copies of the deleted invoice.

Multi-offer references live on `invoice_document_lines`; imported `customer_service_id` links still work. Filters find either reference without multiplying financial totals. Customer merge moves live ownership and drafts while keeping issued snapshot JSON and bytes. Offer deletion removes only its live reference. Importing a generated PDF hash returns the existing invoice, including when a different import category was selected. SQLite backup/restore includes drafts, profiles, number settings, logos, snapshots and both formats.

## Calculation and tax

Pitchary lets you issue PDF-only invoices without VAT IDs or other tax identifiers for either party, including reverse charge. For reverse charge with XRechnung selected, Pitchary checks both VAT IDs.

The server is authoritative. The editor calls the same calculation used for storage, PDF and XML. Quantities support six decimal places, net unit prices four and tax rates two. Decimal strings become scaled `BigInt` values. Each line net amount rounds half-up to cents; VAT rounds half-up once per category/rate group. Totals add rounded minor-unit values. Conflicting reasons within a category/rate are rejected. EUR, USD and GBP use two minor-unit digits.

Supported categories: **S** (explicit positive VAT rate), **AE** (Reverse Charge, zero tax), **E** (explicit exemption/small-business reason). Zero percent never substitutes for a tax category. Treatment is not inferred from customer location.

## Structured invoices

The optional export is **XRechnung 3.0.2, UBL 2.1**, using the PDF's snapshot and number. Local KoSIT checks the official UBL schema, EN 16931 and XRechnung rules before issue. Selecting XML blocks finalization until required data and validation pass. A PDF-only invoice does not require XML-only fields and cannot later acquire XML from changed master data.

Enter the actual buyer reference (BT-10) and electronic buyer address and scheme on the customer record. The seller's electronic address defaults to the company email with scheme `EM`; the seller contact defaults to the owner/additional name, or the company name. Explicitly configured seller values remain in use. A buyer reference is not automatically a Leitweg-ID. Conformance is shown only after a successful stored validator assessment.

Pinned components, checksums, upstream notices and reproduction details are under [vendor/xrechnung](../vendor/xrechnung/). Desktop preparation bundles a pinned Java runtime for offline validation without an OpenAI key. Development uses local Java or `PITCHARY_JAVA`. A complete desktop build remains a separate packaging check.

### Comparing XRechnung validators

KoSIT decides whether Pitchary can issue an invoice and supplies the archived XML report. CI compares it with Rust [einvoice-validator 0.4.0](https://github.com/einvoice-validator/einvoice-validator/tree/v0.4.0). Both use the local configuration from 2026-08-31. The [test setup](../tests/xrechnung/bundle.js) builds UBL and CII bundles from KoSIT’s scenarios and verifies the four stylesheet checksums. The desktop app still generates UBL invoices only.

The comparison covers nine Pitchary cases and all 86 documents in the [official KoSIT release](https://github.com/itplr-kosit/xrechnung-testsuite/releases/tag/v2026-08-31). The release contains 45 UBL and 41 CII documents across the standard, extension, CIUS and CVD directories. Only CI and developers need the test documents and Rust CLI.

To reproduce the checks with Node 26 and Java 21, run these commands from the repository root. Clone the test suite once. Both test commands then work offline.

```sh
npm ci
rustup toolchain install 1.99.1 --profile minimal --no-self-update
cargo +1.99.1 install --locked --no-default-features --version '=0.4.0' einvoice-cli
git clone --depth 1 --branch v2026-08-31 https://github.com/itplr-kosit/xrechnung-testsuite.git artifacts/xrechnung-testsuite
npm run test:xrechnung
npm run test:xrechnung:official
```

The tests compare each scenario, acceptance decision, schema result and rule finding. A finding includes the stylesheet, rule ID, effective severity, message text and XML location. The comparison preserves duplicate findings and ignores order and formatting whitespace. KoSIT stops on a schema error, so the tests require a schema diagnostic from both validators and skip downstream rule comparisons for that input.

**Report compatibility.** The export test checks an accepted invoice with a warning. Rust emits a separate SVRL document for each stylesheet. Pitchary stores and exports a single KoSIT VARL report with an assessment, timestamp and document hash. The integration test checks the archived report against the exact invoice bytes. Matching diagnostics alone cannot establish compatibility with the archive format.

## API

Existing local-only security and structured errors apply.

| Method               | Endpoint                                                            | Purpose                                           |
| -------------------- | ------------------------------------------------------------------- | ------------------------------------------------- |
| GET                  | `/api/finance/creation/options?customer_id=…&customer_service_id=…` | Customers, contacts, eligible offers and defaults |
| GET / PATCH          | `/api/finance/creation/settings`                                    | Shared issuer data, logo and number preview       |
| GET / PATCH          | `/api/finance/creation/profiles/:id`                                | Customer's structured billing profile             |
| POST                 | `/api/finance/creation/calculate`                                   | Authoritative calculation of `items`              |
| GET / POST           | `/api/finance/creation/drafts`                                      | List or create drafts                             |
| GET / PATCH / DELETE | `/api/finance/creation/drafts/:id`                                  | Reopen, save or delete a draft                    |
| GET / POST           | `/api/finance/creation/drafts/:id/preview`                          | Marked draft PDF; no number consumed              |
| POST                 | `/api/finance/creation/drafts/:id/finalize`                         | Validate, render and atomically issue             |
| DELETE               | `/api/finance/invoices/:id`                                         | Delete a complete issued or imported invoice      |
| GET                  | `/api/finance/invoices/:id/file?download=1`                         | Stored final PDF                                  |
| GET                  | `/api/finance/invoices/:id/xml`                                     | Stored validated XML, if selected at issue        |

Draft updates/finalization accept `expected_version` to detect another editor's save. Issued records use the existing invoice, payment, dashboard, revenue and customer APIs.

## Checks

```sh
npm test
npm run test:ui
npm run format:check
```

Focused tests: `tests/invoice-{calculation,creation,exports,integration}.test.js`. Export tests execute KoSIT for all three tax cases, reject altered totals and block external entities. Integration tests exercise real PDF/XML issue, payment, duplicate import, merge, deletion and SQLite backup. Browser coverage exercises the editor and downloads. PDF checks use local Poppler and rendered short/multipage examples for visual inspection. Fixtures use fictitious identities and a generated test-only IBAN.
