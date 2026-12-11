-- Independent audit records; deliberately no foreign keys to mutable CRM data.
CREATE TABLE mcp_action_logs (
 id TEXT PRIMARY KEY CHECK(length(id)=36),
 created_at TEXT NOT NULL,
 tool_name TEXT NOT NULL CHECK(length(tool_name) BETWEEN 1 AND 200),
 operation TEXT NOT NULL CHECK(operation IN ('read','write','unknown')),
 status TEXT NOT NULL CHECK(status IN ('success','partial','error','noop')),
 duration_ms INTEGER NOT NULL CHECK(duration_ms>=0),
 entities_json TEXT NOT NULL CHECK(length(entities_json)<=65536),
 details_json TEXT NOT NULL CHECK(length(details_json)<=65536),
 error_code TEXT CHECK(length(error_code)<=64),
 error_message TEXT CHECK(length(error_message)<=300)
) STRICT;
CREATE INDEX mcp_action_log_recent ON mcp_action_logs(created_at DESC,id DESC);
CREATE INDEX mcp_action_log_status ON mcp_action_logs(status,created_at DESC,id DESC);
CREATE INDEX mcp_action_log_operation ON mcp_action_logs(operation,created_at DESC,id DESC);
