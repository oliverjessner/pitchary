import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { createMCPActionLogInsert } from "./database.js";

const uuid = (value) =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
const text = (value, limit) =>
  typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, limit)
    : "";
const contactFields = ["name", "email", "phone", "position", "linkedin"];
const outreachActions = new Set([
  "get_service_outreach",
  "set_service_exclusive",
  "add_service_reservation",
  "remove_service_reservation",
  "reorder_service_reservations",
  "release_service_ghost",
]);
const actions = new Set([
  ...outreachActions,
  "create_customer",
  "create_person",
  "create_service",
  "update_person",
  "list_customers",
  "list_persons",
  "list_services",
  "list_tags",
  "list_offers",
  "get_offer",
  "add_offer_note",
  "plan_follow_up",
  "complete_follow_up",
  "preview_offer_archive",
  "archive_offers",
  "archive_all_offers",
  "restore_offers",
]);
const reasons = new Set([
  "not_found",
  "already_archived",
  "status_not_terminal",
  "open_follow_up",
  "invoice_draft",
  "billing_missing",
  "billing_unclear",
  "changed_since_preview",
]);
const outcomes = new Set([
  "archived",
  "restored",
  "skipped",
  "already_archived",
  "already_active",
]);
const errors = {
  validation_error: "Invalid input.",
  database_error: "Database access failed.",
  not_found: "Record not found.",
  archived: "Archived records cannot be changed.",
  unknown_tool: "Unknown tool.",
  invalid_params: "Invalid tool-call parameters.",
  internal_error: "Internal tool error.",
  tool_error: "Tool execution failed.",
  batch_skipped: "No selected records could be changed.",
  exclusive_conflict: "Existing offers conflict with exclusivity.",
  reservation_conflict: "Check the current customer queue.",
  ghost_conflict: "The ghosted offer cannot be released.",
};
const entityType = (action) =>
  action.includes("customer")
    ? "customer"
    : action.includes("person")
      ? "person"
      : action.includes("service")
        ? "service"
        : action.includes("tags")
          ? "tag"
          : action.includes("offer") || action.includes("follow_up")
            ? "offer"
            : "record";

// Only explicitly projected metadata reaches disk. Requests, free-form result
// text, CRM notes/contact values and raw exception messages are never copied.
export function createMCPActionLogger(db, definitionFor) {
  const insert = createMCPActionLogInsert(db);
  return (name, args) => {
    const started = performance.now(),
      created_at = new Date().toISOString();
    const definition = definitionFor(name);
    const operation = definition
      ? definition.readOnly
        ? "read"
        : "write"
      : "unknown";
    const suffix = name.replace(/^pitchary_/, "");
    const action = actions.has(suffix) ? suffix : "tool_call";
    let before;
    // Capture prior state only to recognize actual no-ops; never persist values.
    try {
      if (action === "update_person" && uuid(args?.person_id))
        before = db
          .prepare(
            "SELECT name,email,phone,position,linkedin FROM employees WHERE id=?",
          )
          .get(args.person_id);
      if (action === "complete_follow_up" && uuid(args?.follow_up_id))
        before = db
          .prepare("SELECT completed_at FROM planned_follow_ups WHERE id=?")
          .get(args.follow_up_id);
      if (action === "set_service_exclusive" && uuid(args?.service_id))
        before = db
          .prepare("SELECT exclusive FROM services WHERE id=?")
          .get(args.service_id);
    } catch {
      /* Missing diagnostics must not stop tool execution. */
    }
    let finished = false;
    return (result, failure) => {
      if (finished) return;
      finished = true;
      const details = { action },
        entities = [];
      const data = result?.structuredContent;
      let status = "success",
        error_code = null,
        error_message = null;
      const addEntity = (type, row) => {
        const id = row?.offer_id ?? row?.id;
        if (
          !uuid(id) ||
          entities.some((entity) => entity.type === type && entity.id === id) ||
          entities.length >= 100
        )
          return;
        const name = text(row.name ?? row.service_name ?? row.title, 200);
        entities.push({ type, id, ...(name ? { name } : {}) });
      };
      if (failure || result?.isError === true) {
        const code = failure?.code ?? data?.error?.code;
        error_code = Object.hasOwn(errors, code)
          ? code
          : failure
            ? "internal_error"
            : "tool_error";
        error_message = errors[error_code];
        status = "error";
      }
      if (outreachActions.has(action)) {
        addEntity("service", { id: args?.service_id });
        if (
          action === "add_service_reservation" ||
          action === "remove_service_reservation"
        )
          addEntity("customer", { id: args?.customer_id });
        if (action === "add_service_reservation")
          addEntity("person", { id: args?.primary_employee_id });
        if (action === "release_service_ghost")
          addEntity("offer", { id: args?.offer_id });
        if (
          action === "set_service_exclusive" &&
          status !== "error" &&
          before &&
          Boolean(before.exclusive) === data?.record?.exclusive
        )
          status = "noop";
      } else if (
        ["archive_offers", "archive_all_offers", "restore_offers"].includes(
          action,
        )
      ) {
        if (Array.isArray(data?.results)) {
          const results = data.results
            .filter((row) => uuid(row?.offer_id) && outcomes.has(row.outcome))
            .map((row) => ({
              offer_id: row.offer_id,
              outcome: row.outcome,
              reasons: Array.isArray(row.reasons)
                ? row.reasons
                    .slice(0, 8)
                    .map((reason) =>
                      reasons.has(reason?.code) ? reason.code : "other",
                    )
                : [],
            }));
          details.results = results.slice(0, 100);
          const counts = {
            total: results.length,
            changed: 0,
            skipped: 0,
            unchanged: 0,
          };
          for (const row of results) {
            counts[
              ["archived", "restored"].includes(row.outcome)
                ? "changed"
                : row.outcome === "skipped"
                  ? "skipped"
                  : "unchanged"
            ]++;
            addEntity("offer", row);
          }
          details.counts = counts;
          if (status !== "error")
            status = !counts.total
              ? "noop"
              : counts.skipped === counts.total
                ? "error"
                : counts.unchanged === counts.total && counts.total
                  ? "noop"
                  : counts.changed === counts.total
                    ? "success"
                    : "partial";
          if (status === "error" && !error_code) {
            error_code = "batch_skipped";
            error_message = errors.batch_skipped;
          }
        }
      } else if (data?.record && status !== "error") {
        const record = data.record;
        if (
          ["add_offer_note", "plan_follow_up", "complete_follow_up"].includes(
            action,
          )
        ) {
          if (uuid(record.customer_service_id))
            addEntity("offer", { id: record.customer_service_id });
          if (uuid(record.id)) details.record_id = record.id;
          if (action === "complete_follow_up" && before?.completed_at != null) {
            status = "noop";
            details.reason = "already_completed";
          }
        } else addEntity(entityType(action), record);
        if (action === "update_person") {
          details.fields = contactFields.filter(
            (field) =>
              Object.hasOwn(args ?? {}, field) &&
              (!before || before[field] !== record[field]),
          );
          if (!details.fields.length) {
            status = "noop";
            details.reason = "unchanged_fields";
          }
        }
      } else if (Array.isArray(data?.items) && status !== "error") {
        details.counts = {
          returned: data.items.length,
          total:
            Number.isSafeInteger(data.total) && data.total >= 0
              ? data.total
              : data.items.length,
        };
        for (const row of data.items.slice(0, 100))
          addEntity(entityType(action), row);
      }
      // Input contributes only validated identifiers, including failed lookups.
      if (!entities.length) {
        if (uuid(args?.offer_id)) addEntity("offer", { id: args.offer_id });
        else if (uuid(args?.person_id))
          addEntity("person", { id: args.person_id });
      }
      insert({
        id: randomUUID(),
        created_at,
        tool_name: text(name, 200) || "(empty)",
        operation,
        status,
        duration_ms: Math.max(0, Math.round(performance.now() - started)),
        entities,
        details,
        error_code,
        error_message,
      });
    };
  };
}
