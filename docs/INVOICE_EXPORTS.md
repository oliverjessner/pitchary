# Local invoice exports and validation

Invoice PDF and UBL XML consume the same frozen, server-calculated invoice snapshot. UI language changes do not change an issued document. The PDF uses PDFKit's locally supplied Helvetica metrics and embeds any uploaded PNG logo; no browser, internet service, API key or installed office suite is needed to generate it. Generated document bytes are persisted and downloads return those bytes.

Quantities retain up to six decimal places, net unit prices up to four, and VAT rates up to two. The shared calculation module uses scaled `BigInt` values. Line net amounts are rounded half up to cents. VAT is rounded half up once per category/rate subtotal. PDF, UBL monetary totals and finance records all use these calculated integer cents. The PDF prints unit prices with up to four decimals; invoice totals always have two.

## Pinned XRechnung components

Pitchary issues standard **XRechnung 3.0.2** invoices in **UBL 2.1**. The `invoice:validate` command can check both UBL and CII XML. Both paths use [einvoice-validator 0.4.0](https://github.com/einvoice-validator/einvoice-validator/tree/v0.4.0) with the [official configuration dated 2026-08-31](https://github.com/itplr-kosit/validator-configuration-xrechnung/releases/tag/v2026-08-31).

The desktop app bundles the Rust executable with embedded XML schemas, the official scenarios and both sets of EN 16931 and XRechnung stylesheets. Packaging and validation check the scenarios and stylesheets against the SHA-256 digests in [PITCHARY-MANIFEST.json](../vendor/xrechnung/PITCHARY-MANIFEST.json). See [PITCHARY-SOURCES.md](../vendor/xrechnung/PITCHARY-SOURCES.md) for sources and third-party notices. Validation runs offline without Java or rule downloads.

When XML is selected, issuance requires a successful schema check and both rule checks for the standard UBL invoice scenario. Warnings are recorded. Fatal findings, missing resources or an incomplete check block issuance. The validator uses lax schema checks for XAdES elements. Pitchary does not verify digital signatures.

## Validation reports

For new XML invoices, Pitchary stores a version 1 XML report in the namespace `urn:pitchary:invoice-validation:1`. It records the engine and version, schema, scenario, configuration, check time (`checked_at`), assessment and findings. The SHA-256 digest covers the exact invoice XML bytes. You can compare it with the downloaded XML without access to the issuer's current settings.

The stored JSON keeps the existing fields, including `report_xml`, and adds `report_format` set to `pitchary.invoice-validation` and `report_version` set to `1`. Previously issued invoices retain their original serialized KoSIT reports. Consumers should check the report format before parsing XML.

## Development and CLI checks

With Node 26 and rustup installed, run the following from the repository root. Setup uses Rust 1.99.1 and Cargo to install `einvoice-cli` 0.4.0 with `--locked --no-default-features` under `artifacts/invoice-validator`. Desktop builds and publishing run setup automatically.

```sh
npm ci
npm run invoice:setup
npm run invoice:validate -- path/to/invoice.xml
# Optionally save the Pitchary report to a new file
npm run invoice:validate -- path/to/invoice.xml path/to/new-report.xml
node --test tests/invoice-exports.test.js
```

Only the separate [comparison against KoSIT](INVOICE_CREATION.md#comparing-xrechnung-validators) uses Java 21.

The regression tests check standard VAT, reverse charge and explicitly selected tax exemption with the Rust validator. They also submit a well-formed invoice with inconsistent tax totals and require rejection. The generated fixtures contain exclusively fictional businesses, `example.test` contacts, and a generated checksum-valid IBAN with a nonexistent all-zero bank identifier. PDF tests use Poppler `pdfinfo` and `pdftotext` to check A4 pages, repeated table headers, complete descriptions, page totals, frozen document language, draft markings and footer repetition. Visual acceptance additionally renders short and many-position PDFs with `pdftoppm` and inspects the resulting PNGs.

## Supported tax treatments and identifiers

- `S`: selected positive VAT rate. Seller VAT ID or tax registration ID is required for XML.
- `AE`: reverse charge, zero VAT amount and an explicit reverse-charge reason. Pitchary requires seller and buyer VAT IDs only for XML.
- `E`: explicitly chosen exemption or small-business treatment, zero VAT amount, explicit exemption reason.

Zero percent alone never selects a treatment. Invoice lines and category/rate tax subtotals retain their explicit category and reason. The XRechnung option additionally requires structured party addresses and country codes, the real buyer reference BT-10, seller/buyer electronic endpoints with schemes, seller contact details and payment account. An email endpoint commonly uses scheme `EM`. Pitchary never generates a buyer reference from a UUID or automatically treats it as a Leitweg-ID. The bundled rules check code lists and profile requirements.

PDF-only invoices do not require these XML-only fields. Such an issued invoice has no retrospective XML generation path using later customer/settings changes.
