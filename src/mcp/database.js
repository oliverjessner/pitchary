import { statSync, readdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, constants } from "node:sqlite";
import { createRepository } from "../database/repository.js";

const readableTables = new Set([
  "customers",
  "employees",
  "services",
  "service_reservations",
  "service_ghost_releases",
  "service_tags",
  "customer_tag_assignments",
  "service_tag_assignments",
  "finance_customer_profiles",
  "pitch_channels",
  "customer_services",
  "customer_service_status_history",
  "activities",
  "planned_follow_ups",
]);
// Archive eligibility reads billing evidence, never invoice files or XML.
const billingColumns = new Map([
  [
    "invoice_documents",
    new Set([
      "id",
      "customer_id",
      "employee_id",
      "state",
      "content_json",
      "version",
      "invoice_id",
      "updated_at",
      "",
    ]),
  ],
  [
    "invoice_document_lines",
    new Set([
      "document_id",
      "position",
      "customer_service_id",
      "line_json",
      "",
    ]),
  ],
  [
    "finance_invoices",
    new Set([
      "id",
      "category",
      "customer_id",
      "customer_service_id",
      "currency",
      "net_amount_minor",
      "total_amount_minor",
      "tax_amount_minor",
      "status",
      "ingestion_status",
      "extracted_json",
      "updated_at",
      "",
    ]),
  ],
  [
    "finance_invoice_overrides",
    new Set(["invoice_id", "field_name", "override_value", "updated_at", ""]),
  ],
]);
const insertableTables = new Set([
  "customers",
  "employees",
  "services",
  "customer_tag_assignments",
  "service_tag_assignments",
  "finance_customer_profiles",
]);
const functions = new Set([
  "length",
  "trim",
  "coalesce",
  "count",
  "like",
  "json_extract",
]);
const initializingProfile = new WeakSet();
const insertingEntity = new WeakSet();
const updatingPerson = new WeakSet();
const scopedWrites = new WeakMap();
const insertingActionLog = new WeakSet();
const personUpdateColumns = new Set([
  "name",
  "email",
  "phone",
  "position",
  "linkedin",
  "updated_at",
]);
const numberingTriggers = new Set([
  "customer_number_on_create",
  "customer_number_profile_insert",
  "customer_number_profile_update",
]);

// A private, statement-scoped capability: callers cannot supply SQL or callbacks.
// Log rows are append-only and never readable through the MCP connection.
export function createMCPActionLogInsert(db) {
  return (entry) => {
    insertingActionLog.add(db);
    try {
      db.prepare(
        "INSERT INTO mcp_action_logs(id,created_at,tool_name,operation,status,duration_ms,entities_json,details_json,error_code,error_message) VALUES(?,?,?,?,?,?,?,?,?,?)",
      ).run(
        entry.id,
        entry.created_at,
        entry.tool_name,
        entry.operation,
        entry.status,
        entry.duration_ms,
        JSON.stringify(entry.entities),
        JSON.stringify(entry.details),
        entry.error_code,
        entry.error_message,
      );
    } finally {
      insertingActionLog.delete(db);
    }
  };
}

// This capability stays inside the INSERT-only repository. It can initialize
// an email once for an ID that repository has just inserted, then is revoked.
// The SQL statement is fixed; no supplied SQL runs while authorization is open.
export function createMCPProfileInitialization(db) {
  const created = new Set();
  return {
    insert(callback) {
      insertingEntity.add(db);
      try {
        return callback();
      } finally {
        insertingEntity.delete(db);
      }
    },
    created(id) {
      created.add(id);
    },
    initialize(id, email, at) {
      if (!created.delete(id) || !db.isTransaction)
        throw new Error(
          "New customer profile initialization requires its creation transaction.",
        );
      if (!email) return;
      initializingProfile.add(db);
      try {
        db.prepare(
          "UPDATE finance_customer_profiles SET general_email=?,updated_at=? WHERE customer_id=?",
        ).run(email, at, id);
      } finally {
        initializingProfile.delete(db);
      }
    },
  };
}

// Only this fixed statement runs while person updates are authorized. The
// capability never accepts SQL or callbacks and is revoked before returning.
export function createMCPPersonUpdate(db) {
  return (id, values) => {
    if (!db.isTransaction)
      throw new Error("Person updates require their own transaction.");
    if (Object.keys(values).some((key) => !personUpdateColumns.has(key)))
      throw new Error("Only person contact fields may be updated.");
    updatingPerson.add(db);
    try {
      const result = db
        .prepare(
          "UPDATE employees SET name=coalesce(?,name),email=coalesce(?,email),phone=coalesce(?,phone),position=coalesce(?,position),linkedin=coalesce(?,linkedin),updated_at=? WHERE id=? AND archived_at IS NULL",
        )
        .run(
          values.name ?? null,
          values.email ?? null,
          values.phone ?? null,
          values.position ?? null,
          values.linkedin ?? null,
          values.updated_at,
          id,
        );
      if (result.changes !== 1) throw new Error("Person was not updated.");
    } finally {
      updatingPerson.delete(db);
    }
  };
}

// These capabilities use the application's repository statements. They open
// only one table/operation/column set at a time and never authorize triggers.
export function createMCPScopedWrites(db) {
  const repository = createRepository(db);
  function write(operation, table, columns, callback) {
    if (!db.isTransaction)
      throw new Error("Scoped writes require their own transaction.");
    scopedWrites.set(db, { operation, table, columns: new Set(columns) });
    try {
      return callback();
    } finally {
      scopedWrites.delete(db);
    }
  }
  return {
    addServiceReservation(serviceId, customerId, employeeId) {
      return write(constants.SQLITE_INSERT, "service_reservations", [], () =>
        repository.addServiceReservation(serviceId, customerId, employeeId),
      );
    },
    removeServiceReservation(serviceId, customerId) {
      return write(constants.SQLITE_DELETE, "service_reservations", [], () =>
        repository.removeServiceReservation(serviceId, customerId),
      );
    },
    setReservationPosition(serviceId, customerId, position) {
      return write(
        constants.SQLITE_UPDATE,
        "service_reservations",
        ["position"],
        () =>
          repository.setReservationPosition(serviceId, customerId, position),
      );
    },
    releaseServiceGhost(offerId) {
      return write(constants.SQLITE_INSERT, "service_ghost_releases", [], () =>
        repository.releaseServiceGhost(offerId),
      );
    },
    insert(table, record) {
      const columns =
        table === "activities"
          ? [
              "id",
              "customer_service_id",
              "employee_id",
              "type",
              "channel",
              "note",
              "occurred_at",
              "created_at",
              "price_field",
              "previous_price_minor",
              "new_price_minor",
            ]
          : table === "planned_follow_ups"
            ? [
                "id",
                "customer_service_id",
                "due_at",
                "note",
                "created_at",
                "completed_at",
              ]
            : [];
      if (
        !columns.length ||
        Object.keys(record).some((key) => !columns.includes(key))
      )
        throw new Error("Unsupported offer insert.");
      if (
        table === "activities" &&
        (record.type !== "note" ||
          record.employee_id !== null ||
          record.channel !== null ||
          record.price_field !== null ||
          record.previous_price_minor !== null ||
          record.new_price_minor !== null)
      )
        throw new Error("Only offer notes may be inserted as activities.");
      if (table === "planned_follow_ups" && record.completed_at !== null)
        throw new Error("Follow-ups must start as planned.");
      return write(constants.SQLITE_INSERT, table, columns, () =>
        repository.insert(table, record),
      );
    },
    update(table, id, values) {
      const columns =
        table === "customer_services"
          ? ["archived_at", "updated_at"]
          : table === "services"
            ? ["exclusive", "updated_at"]
            : table === "planned_follow_ups"
              ? ["completed_at"]
              : [];
      if (
        !columns.length ||
        Object.keys(values).length !== columns.length ||
        columns.some((key) => !Object.hasOwn(values, key))
      )
        throw new Error(
          "Only service exclusivity, offer archive state or explicit follow-up completion may be updated.",
        );
      return write(constants.SQLITE_UPDATE, table, columns, () =>
        repository.update(table, id, values),
      );
    },
  };
}

export function restrictMCPDatabase(db) {
  if (typeof db.setAuthorizer !== "function")
    throw new Error(
      "Pitchary MCP requires Node.js 26 with SQLite authorization support.",
    );
  db.setAuthorizer((action, table, value, database, trigger) => {
    const scoped = scopedWrites.get(db);
    if (
      (updatingPerson.has(db) || scoped || insertingActionLog.has(db)) &&
      trigger &&
      [
        constants.SQLITE_INSERT,
        constants.SQLITE_UPDATE,
        constants.SQLITE_DELETE,
      ].includes(action)
    )
      return constants.SQLITE_DENY;
    // Unknown triggers must never gain write access through a permitted insert.
    if (
      trigger &&
      action === constants.SQLITE_INSERT &&
      !(
        trigger === "customer_number_on_create" &&
        table === "finance_customer_profiles"
      )
    )
      return constants.SQLITE_DENY;
    if (database && database !== "main") return constants.SQLITE_DENY;
    if (!trigger && scoped?.operation === action && scoped.table === table)
      return action !== constants.SQLITE_UPDATE || scoped.columns.has(value)
        ? constants.SQLITE_OK
        : constants.SQLITE_DENY;
    if (action === constants.SQLITE_READ)
      return readableTables.has(table) ||
        (table === "customer_number_sequence" &&
          numberingTriggers.has(trigger) &&
          ["id", "next_value"].includes(value)) ||
        billingColumns.get(table)?.has(value) ||
        // SQLite checks this nullable foreign key when inserting a new profile.
        (table === "finance_invoices" && value === "id") ||
        // Parent inserts check outstanding child foreign keys without exposing
        // any invoice content or amounts to the MCP.
        (insertingEntity.has(db) &&
          ((table === "invoice_documents" &&
            ["customer_id", "employee_id"].includes(value)) ||
            (table === "finance_invoices" && value === "customer_id") ||
            (table === "customer_services" &&
              ["customer_id", "primary_employee_id"].includes(value)) ||
            (table === "activities" && value === "employee_id")))
        ? constants.SQLITE_OK
        : constants.SQLITE_DENY;
    if (action === constants.SQLITE_INSERT)
      return insertableTables.has(table) ||
        (!trigger && insertingActionLog.has(db) && table === "mcp_action_logs")
        ? constants.SQLITE_OK
        : constants.SQLITE_DENY;
    if (action === constants.SQLITE_FUNCTION)
      return functions.has(value) ||
        (numberingTriggers.has(trigger) &&
          ["printf", "substr", "upper", "max", "glob"].includes(value))
        ? constants.SQLITE_OK
        : constants.SQLITE_DENY;
    if (action === constants.SQLITE_UPDATE)
      return (table === "customer_number_sequence" &&
        [
          "customer_number_profile_insert",
          "customer_number_profile_update",
        ].includes(trigger) &&
        value === "next_value") ||
        (table === "finance_customer_profiles" &&
          !trigger &&
          initializingProfile.has(db) &&
          ["general_email", "updated_at"].includes(value)) ||
        (table === "employees" &&
          !trigger &&
          updatingPerson.has(db) &&
          personUpdateColumns.has(value))
        ? constants.SQLITE_OK
        : constants.SQLITE_DENY;
    if (
      action === constants.SQLITE_SELECT ||
      action === constants.SQLITE_TRANSACTION
    )
      return constants.SQLITE_OK;
    // In particular: UPDATE, DELETE, PRAGMA, ATTACH and every schema change.
    return constants.SQLITE_DENY;
  });
  return db;
}

export function openMCPDatabase(filename) {
  if (typeof filename !== "string" || !path.isAbsolute(filename))
    throw new Error(
      "Provide an absolute existing database path with --database or DATABASE_PATH.",
    );
  if (!statSync(filename).isFile())
    throw new Error("MCP database must be an existing regular file.");
  const db = new DatabaseSync(filename, {
    timeout: 5000,
    enableForeignKeyConstraints: true,
    allowExtension: false,
    defensive: true,
  });
  try {
    // Read schema metadata only. Starting the MCP never runs migrations or
    // synchronizes channel configuration; the application owns those writes.
    const migrations = readdirSync(
      new URL("../database/migrations/", import.meta.url),
    )
      .filter((name) => /^\d+.*\.sql$/.test(name))
      .map((name) => Number(name.split("_")[0]));
    if (
      db.prepare("PRAGMA user_version").get().user_version !==
      Math.max(...migrations)
    )
      throw new Error(
        "Database schema does not match this Pitchary version. Open the database in the matching Pitchary application first.",
      );
    for (const table of [
      ...readableTables,
      ...billingColumns.keys(),
      "customer_number_sequence",
      "mcp_action_logs",
    ]) {
      const row = db
        .prepare("SELECT type FROM sqlite_schema WHERE name=?")
        .get(table);
      if (row?.type !== "table")
        throw new Error("Database is not a supported Pitchary database.");
    }
    return restrictMCPDatabase(db);
  } catch (error) {
    db.close();
    throw error;
  }
}
