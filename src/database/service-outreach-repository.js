export function createServiceOutreachRepository(db) {
  return {
    // Archive is a visibility filter. It does not cancel an offer or a sale.
    offeredCustomerPairs: () =>
      db
        .prepare(
          `SELECT DISTINCT service_id,customer_id FROM customer_services
           ORDER BY service_id,customer_id`,
        )
        .iterate(),
    blockingOffers: (serviceId) =>
      db
        .prepare(
          `
        SELECT cs.id,cs.status FROM customer_services cs
        LEFT JOIN service_ghost_releases g ON g.customer_service_id=cs.id
        WHERE cs.service_id=? AND cs.status<>'rejected'
          AND (cs.status<>'ghosted' OR g.customer_service_id IS NULL)
        ORDER BY cs.status_since DESC,cs.id`,
        )
        .all(serviceId),
    serviceReservations: (serviceId) =>
      db
        .prepare(
          `
        SELECT r.position,c.id AS customer_id,c.name AS customer_name,
               e.id AS primary_employee_id,e.name AS employee_name
        FROM service_reservations r
        JOIN customers c ON c.id=r.customer_id AND c.archived_at IS NULL
        LEFT JOIN employees e ON e.id=r.primary_employee_id
          AND e.customer_id=c.id AND e.archived_at IS NULL
        WHERE r.service_id=? ORDER BY r.position,r.customer_id`,
        )
        .all(serviceId),
    matchingCustomerTags: (serviceId) =>
      db
        .prepare(
          `
        SELECT c.id AS customer_id,c.name AS customer_name,t.name AS tag
        FROM service_tag_assignments s
        JOIN service_tags t ON t.id=s.tag_id
        JOIN customer_tag_assignments a ON a.tag_id=s.tag_id
        JOIN customers c ON c.id=a.customer_id
        WHERE s.service_id=? AND c.archived_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM customer_services cs
            WHERE cs.service_id=s.service_id AND cs.customer_id=c.id)
          AND NOT EXISTS (SELECT 1 FROM service_reservations r
            WHERE r.service_id=s.service_id AND r.customer_id=c.id)
        ORDER BY c.name COLLATE NOCASE,c.id,t.name_key`,
        )
        .all(serviceId),
    contactedOrReserved: (serviceId, customerId) =>
      db
        .prepare(
          `
        SELECT 1 FROM service_reservations WHERE service_id=? AND customer_id=?
        UNION ALL SELECT 1 FROM customer_services WHERE service_id=? AND customer_id=?
        LIMIT 1`,
        )
        .get(serviceId, customerId, serviceId, customerId),
    addServiceReservation: (serviceId, customerId, employeeId) =>
      db
        .prepare(
          `
        INSERT INTO service_reservations(service_id,customer_id,primary_employee_id,position)
        VALUES(?,?,?,COALESCE((SELECT position+1 FROM service_reservations
          WHERE service_id=? ORDER BY position DESC LIMIT 1),0))`,
        )
        .run(serviceId, customerId, employeeId, serviceId),
    removeServiceReservation: (serviceId, customerId) =>
      db
        .prepare(
          "DELETE FROM service_reservations WHERE service_id=? AND customer_id=? RETURNING primary_employee_id",
        )
        .get(serviceId, customerId),
    setReservationPosition: (serviceId, customerId, position) =>
      db
        .prepare(
          "UPDATE service_reservations SET position=? WHERE service_id=? AND customer_id=?",
        )
        .run(position, serviceId, customerId),
    releaseServiceGhost: (offerId) =>
      db
        .prepare(
          "INSERT INTO service_ghost_releases(customer_service_id) VALUES(?)",
        )
        .run(offerId),
    resetServiceGhost: (offerId) =>
      db
        .prepare(
          "DELETE FROM service_ghost_releases WHERE customer_service_id=?",
        )
        .run(offerId),
  };
}
