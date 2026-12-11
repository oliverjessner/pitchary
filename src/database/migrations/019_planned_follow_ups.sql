-- Plans are separate from immutable, already-performed timeline activities.
-- Date-only plans retain their precision; no midnight or contact is invented.
CREATE TABLE planned_follow_ups (
 id TEXT PRIMARY KEY CHECK(length(id)=36),
 customer_service_id TEXT NOT NULL REFERENCES customer_services(id) ON DELETE CASCADE,
 due_at TEXT NOT NULL CHECK(length(due_at)>=10),
 note TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL,
 completed_at TEXT
) STRICT;
CREATE INDEX planned_follow_up_offer ON planned_follow_ups(customer_service_id,completed_at,due_at);
