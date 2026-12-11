export function listMCPActionLogs(
  db,
  { status, operation, limit = 50, offset = 0 } = {},
) {
  const clauses = [],
    values = [];
  for (const [key, value] of Object.entries({ status, operation })) {
    if (value) {
      clauses.push(`${key}=?`);
      values.push(value);
    }
  }
  const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
  const total = db
    .prepare(`SELECT count(*) AS total FROM mcp_action_logs${where}`)
    .get(...values).total;
  const items = db
    .prepare(
      `SELECT * FROM mcp_action_logs${where} ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`,
    )
    .all(...values, limit, offset)
    .map(({ entities_json, details_json, ...row }) => ({
      ...row,
      entities: JSON.parse(entities_json),
      details: JSON.parse(details_json),
    }));
  return {
    items,
    total,
    limit,
    offset,
    next_offset: offset + items.length < total ? offset + items.length : null,
  };
}
