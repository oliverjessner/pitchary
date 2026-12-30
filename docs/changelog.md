# 4.0.1

- Pitchary now uses a blue paper plane icon in the app and Dock.

# 4.0.0

- Last update of the year 2026! Trying to achieve some parity across PineFetch, NO-BULLSHIT-RSS, BulkPixel, and Pitchary.
- Find companies that have yet to receive an offer for an unsold idea. Filter ideas by tag and prepare an offer from Sales opportunities.
- Scroll ideas and companies independently in Sales opportunities. Keep filters and column headers visible while scrolling invoices, services, companies, people and MCP activities.

# 2.1.6

- allow invoices for small business without UID/VAT number
- Use the collapsible sidebar from `oli-designsystem` 1.1.0 with persistent navigation, keyboard tooltips and quick access to settings.

# 2.1.0

- Filter services by sales status and manage exclusive offers with waiting lists and tag-based customer suggestions.
- Switch between Companies and People under Customers in one shared directory.
- Archive eligible offers in the visible Rejected or Done column, or preview and archive a whole phase via MCP.
- Select one or more customers when creating offers from a service or the pipeline.
- Show a Follow-up badge on active pipeline cards after more than five days in Open.
- Explore revenue and expenses in Reports by year, currency and payment status. Search and sort customers or suppliers, compare shares and expand their invoices.
- Choose Mixed to see all currencies together, with separate totals, shares and sorting for each currency.
- Edit expense invoice details directly in an invoice list or an expanded report.

# 2.0.0

- Choose your theme and language and open About from the shared app settings.
- Choose a folder for issued invoice PDFs in the native folder picker.
- Open the draft PDF directly with one click on Preview.
- Label contact and bank details in the PDF footer and show the VAT ID with the recipient.
- Edit, duplicate and reorder invoice lines in a compact table with live totals.
- Keep each invoice item on one row and enter the reason for tax exemption once under Notes.
- Review and edit the recipient without leaving the invoice and see which required details are missing.
- Keep invoice totals and actions in a sidebar beside a simpler, responsive editor.
- Wait for the invoice total before clicking Preview in the browser test.

# 1.4.0

- Show saved customer and billing details in the customer overview.
- Edit customer details, billing information and tags in one form.
- Group customer metrics in one card below the invoices.
- Remove the global “New offer” bar and redundant form hints.
- Read issued invoices directly from the database. Only scan folders for expenses.
- Combine folder monitoring and invoice recognition in one settings tab.
- Choose between Codex CLI and the OpenAI API for expense invoice recognition.
- Use i18next for offline German and English translations and plural forms.
- Fix a permissions error when copying Java files during desktop builds.

# 1.3.0

- Persist MCP tool actions, including reads, errors and partial batch outcomes, in a separate activity log with a filtered, paginated German/English table.

# 1.2.0

- Add MCP offer search, ID-based reads and notes with customer/media context.
- Keep planned follow-ups separate from recorded activities, with date-only deadlines and explicit completion.
- Add read-only archive previews and safe ID-based offer archive/restore, protecting unbilled work, open follow-ups and invoice history.
- Use structured address fields throughout customer and invoice forms; retain existing free-text addresses as historical data.

# 1.1.0

- Update the bundled OJ design system to version 1.0.0.
- Add persistent light and dark themes with the shared Appearance toggle, system preference and prepaint restoration across app restarts.
- Replace the native About panel with the shared, themed OJ About dialog, using Tauri app metadata and the existing external-link handler from Settings and the native menu.
- Fix the Cookie nonce-reuse and Minimatch matcher-cache security issues.
- Add phone numbers to people, including editable forms, call links, search and MCP creation.
- Allow editing active people's names, email addresses, phone numbers, positions and LinkedIn links through MCP.
- Remove the Analytics menu and screen, and redirect old Analytics links to the dashboard.

# 1.0.1

- info window update
- Remove disposable invoice check directories and older local release copies whose DMG checksum matches the published GitHub asset; retain the current release and report unverified versions.

# 1.0.0

- Keep invoice recipient data fixed to the selected customer, assign editable sequential customer numbers, and use service periods instead of a separate service day.
- Create outgoing invoices from drafts and multiple offers, with local PDF and validated XRechnung XML exports.
- Focus the current search field with Cmd+F or Ctrl+F and select its text.
- Allow future timestamps for pitches, status changes and contact activities while preserving chronological status history.

# 0.7.4

- Purge customer websites and contact LinkedIn links with Linkary before saving and customer icon lookups.
- Allow 16 MiB responses in Fetchary and the customer icon HTTP transport.

# 0.7.1

- Automatically fetch customer icons with Fetchary during MCP creation.
- Add a “Refetch icon” button to customer details.

# 0.7.0

- Move language selection to the new General settings tab.
- Persist German and English interface preferences using shared translation catalogs.
- Replace the People list's LinkedIn column with a sortable creation date.
- Archive rejected offers directly from the pipeline.
- Add editable offer dates, including past dates, to new and existing offers.
- Sort service table columns in both directions, matching the customer table.
- Place the automatic logo lookup hint directly below “Upload logo”.
- Separate activities in contact and offer timelines with visible dots and lines.
- Show the number of customer pitches in the service table's “Pitched” column.

# 0.6.5

- Add MCP tools to create and list customers, contacts and services; block editing, archiving, deletion and arbitrary SQL.
- Install the OJ design system from npm; update it with `npm run update:designsystem` and automatically sync browser assets and licenses.
- Clean generated build, runtime and test files after successful publishing; preserve releases, databases and backups, and skip cleanup on errors or dry runs.
- Update dependencies and align package, lockfile, Cargo and Tauri versions to `0.6.5`.

# 0.6.4

- Use `diskutil image create` on current macOS, retry temporary “Resource busy” errors and validate images before replacing existing DMGs.
- Backport the GLib fix for RUSTSEC-2024-0429 to Tauri/GTK3; run the original iterator regression tests in CI release builds.
- Preserve filters and search terms per view across navigation and reloads.
- Show only customers with revenue invoices in the revenue overview; hide standalone invoice profiles and expense-only customers.
- Add a service tag column and searchable multiselect filter, combined with text search and archive filters.

# 0.6.2

- Use OJ 0.2.2 multiselects for customer, people and pipeline tag filters, with search and keyboard support. Bundle the corrected OJ build for reproducible installs.
- Add sortable tag columns to customer and people lists.

# 0.6.1

- Restore automatic customer logos with Fetchary 2.0.4, including local HTTP websites.
- Share tags across companies and services, with customer assignments, customer and people filters, and tag preservation during customer merges.
- Sort customer and people tables in both directions using accessible column headers and direction indicators.
- Open invoice PDFs in authenticated Tauri app windows without the opener plugin intercepting internal links.
- Add direct LinkedIn profile links to the people list.
- Add a searchable people menu with archived records and direct links to contact details, offers and activities.
- Use consistent OJ selects across filters and forms, including invoices and settings.
- Add the employee view.
- Add a context menu.
- Fix false missing invoice files when closing during a folder scan and restore unchanged PDFs without reprocessing.

# 0.4.4

- Automate publishing.

# 0.1.0

- Integrate invoice management.
