ALTER TABLE services ADD COLUMN exclusive INTEGER NOT NULL DEFAULT 0 CHECK(exclusive IN (0,1));

CREATE TABLE service_reservations (
 service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
 customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
 primary_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
 position INTEGER NOT NULL CHECK(position>=0),
 PRIMARY KEY(service_id,customer_id)
) STRICT;
CREATE INDEX service_queue ON service_reservations(service_id,position);
CREATE INDEX customer_reservations ON service_reservations(customer_id);

-- A release applies only for the current ghosted status, even while archived.
CREATE TABLE service_ghost_releases (
 customer_service_id TEXT PRIMARY KEY REFERENCES customer_services(id) ON DELETE CASCADE
) STRICT;
