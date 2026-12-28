# XRechnung resources used by Pitchary

The source checkout contains the unmodified official XRechnung 3.0.2 validator configuration `v2026-08-31` and KoSIT Validator `1.6.3` standalone JAR with their original notices, documentation and licenses. The adjacent `PITCHARY-MANIFEST.json` records source URLs and SHA-256 digests. Only the comparison tests use the JAR and its embedded dependency notices.

The desktop app runs `einvoice-validate` from the Rust package `einvoice-cli` 0.4.0. Its embedded schemas and third-party components are covered by the notices in `runtime/EINVOICE-LICENSES`, generated with `einvoice-validate --licenses`. Pitchary supplies the official `scenarios.xml` and four EN 16931 and XRechnung stylesheets for UBL and CII. These files retain their original notices and ship with the Apache 2.0 `CONFIGURATION-LICENSE`.

## Source projects

- https://github.com/einvoice-validator/einvoice-validator/tree/v0.4.0
- https://github.com/itplr-kosit/validator-configuration-xrechnung/tree/v2026-08-31
- https://github.com/itplr-kosit/validator/tree/v1.6.3
- https://docs.oasis-open.org/ubl/os-UBL-2.1/UBL-2.1.zip
- https://github.com/ConnectingEurope/eInvoicing-EN16931/releases/tag/validation-1.3.16

See `docs/INVOICE_EXPORTS.md` in the source checkout for validation and reporting details.
