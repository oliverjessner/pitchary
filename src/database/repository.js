import {
  customerBillingFields,
  saveCustomerBilling,
} from "../business/customer-billing.js";
import { invalid } from "../business/validation.js";
import { createServiceOutreachRepository } from "./service-outreach-repository.js";

const tables = new Set([
  "customers",
  "employees",
  "services",
  "customer_services",
  "customer_service_status_history",
  "activities",
  "service_tags",
  "planned_follow_ups",
]);
const joins = `SELECT cs.*, c.name AS customer_name, c.archived_at AS customer_archived_at, c.logo_data IS NOT NULL AS customer_has_logo, c.updated_at AS customer_updated_at, s.name AS service_name, s.exclusive AS service_exclusive, s.archived_at AS service_archived_at, e.name AS employee_name FROM customer_services cs JOIN customers c ON c.id=cs.customer_id JOIN services s ON s.id=cs.service_id LEFT JOIN employees e ON e.id=cs.primary_employee_id`;
// The current status of every offer counts, including archived offers.
const serviceSalesStatus = `(
  SELECT CASE
    WHEN count(*) = 0 THEN 'never_offered'
    WHEN count(*) FILTER (WHERE status IN ('accepted','done')) > 0 THEN 'sold'
    WHEN count(*) FILTER (WHERE status IN ('open','pitched')) > 0 THEN 'in_negotiation'
    WHEN count(DISTINCT customer_id) >= 2
      AND count(*) FILTER (WHERE status IN ('rejected','ghosted')) = count(*) THEN 'unsold'
    ELSE NULL
  END FROM customer_services WHERE service_id=services.id
) AS sales_status`;
const projection = (name) =>
  name === "customers"
    ? "id,name,note,website,logo_mime,created_at,updated_at,archived_at,customer_type,logo_data IS NOT NULL AS has_logo," +
      customerBillingFields
        .map(
          (field) =>
            `COALESCE((SELECT ${field} FROM finance_customer_profiles WHERE customer_id=customers.id),'') AS ${field}`,
        )
        .join(",")
    : name === "services"
      ? `services.*, ${serviceSalesStatus}, (SELECT count(*) FROM customer_service_status_history h JOIN customer_services cs ON cs.id=h.customer_service_id WHERE cs.service_id=services.id AND h.to_status='pitched')+(SELECT count(*) FROM activities a JOIN customer_services cs ON cs.id=a.customer_service_id WHERE cs.service_id=services.id AND a.type='pitch') AS pitched_count`
      : name === "service_tags"
        ? "id,name,note,color,created_at,updated_at"
        : "*";
export function createRepository(db) {
  const serviceRecord = (row) =>
    row && { ...row, exclusive: Boolean(row.exclusive) };
  const table = (name) => {
    if (!tables.has(name)) throw new Error("Unknown repository");
    return name;
  };
  return {
    ...createServiceOutreachRepository(db),
    pitchChannels: () =>
      db
        .prepare("SELECT id,label FROM pitch_channels ORDER BY sort_order,id")
        .all(),
    tags: () =>
      db
        .prepare(
          "SELECT t.id,t.name,t.note,t.color,t.created_at,t.updated_at,(SELECT count(*) FROM service_tag_assignments a WHERE a.tag_id=t.id) AS service_count,(SELECT count(*) FROM customer_tag_assignments a WHERE a.tag_id=t.id) AS customer_count FROM service_tags t ORDER BY t.name_key,t.id",
        )
        .all(),
    tagByKey: (key) =>
      db.prepare("SELECT id FROM service_tags WHERE name_key=?").get(key),
    serviceTags: (id) =>
      db
        .prepare(
          `SELECT t.id,t.name,t.note,t.color,a.service_id FROM service_tags t JOIN service_tag_assignments a ON a.tag_id=t.id ${id ? "WHERE a.service_id=?" : ""} ORDER BY t.name_key,t.id`,
        )
        .all(...(id ? [id] : [])),
    replaceServiceTags(id, tagIds) {
      db.prepare("DELETE FROM service_tag_assignments WHERE service_id=?").run(
        id,
      );
      const insert = db.prepare(
        "INSERT INTO service_tag_assignments(service_id,tag_id) VALUES(?,?)",
      );
      tagIds.forEach((tagId) => insert.run(id, tagId));
    },
    customerTags: (id) =>
      db
        .prepare(
          `SELECT t.id,t.name,t.note,t.color,a.customer_id FROM service_tags t JOIN customer_tag_assignments a ON a.tag_id=t.id ${id ? "WHERE a.customer_id=?" : ""} ORDER BY t.name_key,t.id`,
        )
        .all(...(id ? [id] : [])),
    replaceCustomerTags(id, tagIds) {
      db.prepare(
        "DELETE FROM customer_tag_assignments WHERE customer_id=?",
      ).run(id);
      const insert = db.prepare(
        "INSERT INTO customer_tag_assignments(customer_id,tag_id) VALUES(?,?)",
      );
      tagIds.forEach((tagId) => insert.run(id, tagId));
    },
    deleteTag: (id) =>
      db.prepare("DELETE FROM service_tags WHERE id=?").run(id),
    get(name, id) {
      const row = db
        .prepare(`SELECT ${projection(name)} FROM ${table(name)} WHERE id=?`)
        .get(id);
      return name === "services" ? serviceRecord(row) : row;
    },
    customerLogo: (id) =>
      db
        .prepare("SELECT logo_data,logo_mime FROM customers WHERE id=?")
        .get(id),
    saveCustomerEmail(id, email, at) {
      db.prepare(
        "INSERT INTO finance_customer_profiles(customer_id,general_email,created_at,updated_at) VALUES(?,?,?,?) ON CONFLICT(customer_id) DO UPDATE SET general_email=excluded.general_email,updated_at=excluded.updated_at",
      ).run(id, email, at, at);
    },
    saveCustomerBilling(id, data, at, options) {
      saveCustomerBilling(db, id, data, at, options);
    },
    list(name, { archived = false, search = "", customer_id } = {}) {
      const clauses = ["archived_at IS " + (archived ? "NOT NULL" : "NULL")];
      const params = [];
      if (search) {
        const tagAssignment =
          name === "services"
            ? "service_tag_assignments a WHERE a.service_id=services.id"
            : name === "customers"
              ? "customer_tag_assignments a WHERE a.customer_id=customers.id"
              : name === "employees"
                ? "customer_tag_assignments a WHERE a.customer_id=employees.customer_id"
                : null;
        const fields = [
          "name",
          ...(name === "employees"
            ? [
                "email",
                "phone",
                "position",
                "linkedin",
                "(SELECT name FROM customers WHERE id=employees.customer_id)",
              ]
            : ["note"]),
          ...(name === "services" ? ["url"] : []),
          ...(name === "customers"
            ? [
                "website",
                "COALESCE((SELECT customer_number FROM finance_customer_profiles WHERE customer_id=customers.id),'')",
                "COALESCE((SELECT billing_address FROM finance_customer_profiles WHERE customer_id=customers.id),'')",
                "COALESCE((SELECT general_email FROM finance_customer_profiles WHERE customer_id=customers.id),'')",
              ]
            : []),
        ];
        clauses.push(
          "(" +
            fields.map((field) => field + " LIKE ? ESCAPE '\\'").join(" OR ") +
            (tagAssignment
              ? ` OR EXISTS (SELECT 1 FROM ${tagAssignment} AND EXISTS (SELECT 1 FROM service_tags t WHERE t.id=a.tag_id AND t.name LIKE ? ESCAPE '\\'))`
              : "") +
            ")",
        );
        const term = "%" + search.replace(/[\\%_]/g, "\\$&") + "%";
        params.push(...fields.map(() => term));
        if (tagAssignment) params.push(term);
      }
      if (customer_id) {
        clauses.push("customer_id=?");
        params.push(customer_id);
      }
      const rows = db
        .prepare(
          `SELECT ${projection(name)}${name === "employees" ? ",(SELECT name FROM customers WHERE id=employees.customer_id) AS customer_name,(SELECT archived_at FROM customers WHERE id=employees.customer_id) AS customer_archived_at" : ""} FROM ${table(name)} WHERE ${clauses.join(" AND ")} ORDER BY name COLLATE NOCASE,id`,
        )
        .all(...params);
      return name === "services" ? rows.map(serviceRecord) : rows;
    },
    insert(name, record) {
      const keys = Object.keys(record);
      try {
        db.prepare(
          `INSERT INTO ${table(name)} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`,
        ).run(...Object.values(record));
      } catch (error) {
        if (
          name === "customers" &&
          error.message?.includes("Customer number sequence is exhausted")
        )
          invalid(
            "Der Kundennummernkreis ist ausgeschöpft.",
            "customer_number",
          );
        throw error;
      }
      return record;
    },
    update(name, id, record) {
      const keys = Object.keys(record);
      db.prepare(
        `UPDATE ${table(name)} SET ${keys.map((k) => k + "=?").join(",")} WHERE id=?`,
      ).run(...Object.values(record), id);
      return this.get(name, id);
    },
    relationships(filters = {}) {
      const clauses = [],
        params = [];
      for (const key of [
        "customer_id",
        "service_id",
        "pitch_channel",
        "status",
      ])
        if (filters[key]) {
          clauses.push(`cs.${key}=?`);
          params.push(filters[key]);
        }
      if (filters.employee_id) {
        clauses.push(
          "(cs.primary_employee_id=? OR EXISTS (SELECT 1 FROM activities a WHERE a.customer_service_id=cs.id AND a.employee_id=?))",
        );
        params.push(filters.employee_id, filters.employee_id);
      }
      for (const [filter, column] of [
        ["title", "s.name"],
        ["customer", "c.name"],
      ])
        if (filters[filter]) {
          clauses.push(`${column} LIKE ? ESCAPE '\\'`);
          params.push("%" + filters[filter].replace(/[\\%_]/g, "\\$&") + "%");
        }
      if (filters.archived !== undefined) {
        clauses.push(
          "cs.archived_at IS " + (filters.archived ? "NOT NULL" : "NULL"),
        );
      }
      if (filters.from) {
        clauses.push("cs.created_at>=?");
        params.push(filters.from + "T00:00:00.000Z");
      }
      if (filters.to) {
        clauses.push("cs.created_at<=?");
        params.push(filters.to + "T23:59:59.999Z");
      }
      return db
        .prepare(
          joins +
            (clauses.length ? " WHERE " + clauses.join(" AND ") : "") +
            " ORDER BY cs.created_at DESC,cs.id",
        )
        .all(...params);
    },
    relationship: (id) => db.prepare(joins + " WHERE cs.id=?").get(id),
    plannedFollowUps: (id) =>
      db
        .prepare(
          "SELECT * FROM planned_follow_ups WHERE customer_service_id=? ORDER BY due_at,created_at,id",
        )
        .all(id),
    offerBillingEvidence(id) {
      const documents = db
        .prepare(
          "SELECT d.id,d.customer_id,d.state,d.content_json,d.version,d.invoice_id,d.updated_at,l.position,l.line_json,l.customer_service_id FROM invoice_document_lines l JOIN invoice_documents d ON d.id=l.document_id WHERE l.customer_service_id=? ORDER BY d.id,l.position",
        )
        .all(id);
      const invoices = db
        .prepare(
          "SELECT id,category,customer_id,customer_service_id,currency,net_amount_minor,total_amount_minor,tax_amount_minor,status,ingestion_status,extracted_json,updated_at FROM finance_invoices WHERE customer_service_id=? OR id IN (SELECT d.invoice_id FROM invoice_documents d JOIN invoice_document_lines l ON l.document_id=d.id WHERE l.customer_service_id=?) OR id IN (SELECT invoice_id FROM finance_invoice_overrides WHERE field_name='customer_service_id' AND json_extract(override_value,'$')=?) ORDER BY id",
        )
        .all(id, id, id);
      const overrides = db
        .prepare(
          "SELECT invoice_id,field_name,override_value,updated_at FROM finance_invoice_overrides WHERE invoice_id IN (SELECT id FROM finance_invoices WHERE customer_service_id=? OR id IN (SELECT d.invoice_id FROM invoice_documents d JOIN invoice_document_lines l ON l.document_id=d.id WHERE l.customer_service_id=?) OR id IN (SELECT invoice_id FROM finance_invoice_overrides WHERE field_name='customer_service_id' AND json_extract(override_value,'$')=?)) ORDER BY invoice_id,field_name",
        )
        .all(id, id, id);
      return { documents, invoices, overrides };
    },
    deleteRelationship: (id) =>
      db.prepare("DELETE FROM customer_services WHERE id=?").run(id),
    history: (id) =>
      db
        .prepare(
          "SELECT * FROM customer_service_status_history WHERE customer_service_id=? ORDER BY occurred_at,recorded_at,rowid",
        )
        .all(id),
    activities(id, { employee_id } = {}) {
      const clauses = [],
        params = [];
      if (id) {
        clauses.push("a.customer_service_id=?");
        params.push(id);
      }
      if (employee_id) {
        clauses.push("a.employee_id=?");
        params.push(employee_id);
      }
      return db
        .prepare(
          `SELECT a.*,e.name AS employee_name,c.name AS customer_name,s.name AS service_name,cs.currency,cs.archived_at AS relationship_archived_at FROM activities a LEFT JOIN employees e ON e.id=a.employee_id JOIN customer_services cs ON cs.id=a.customer_service_id JOIN customers c ON c.id=cs.customer_id JOIN services s ON s.id=cs.service_id ${clauses.length ? "WHERE " + clauses.join(" AND ") : ""} ORDER BY a.occurred_at DESC,a.rowid DESC`,
        )
        .all(...params);
    },
    allHistory: () =>
      db
        .prepare(
          "SELECT * FROM customer_service_status_history ORDER BY occurred_at,recorded_at,rowid",
        )
        .all(),
    counts: () =>
      Object.fromEntries(
        ["customers", "services", "customer_services"].map((t) => [
          t,
          db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n,
        ]),
      ),
  };
}
