import { transaction } from "../database/database.js";
import { AppError, allowedKeys, invalid, uuid } from "./validation.js";

const active = ({ status }) => status === "open" || status === "pitched";
const sold = ({ status }) => status === "accepted" || status === "done";
const conflict = (message) => {
  throw new AppError(409, "exclusive_conflict", message);
};
const soldMessage = "Diese exklusive Dienstleistung wurde bereits verkauft.";

export function createServiceOutreach(db, repo, { requireRecord, contact }) {
  function blockerFor(service, exceptId) {
    if (service.archived_at && !exceptId)
      return { blocker: "archived", offer_id: null };
    const offers = service.exclusive
      ? repo.blockingOffers(service.id).filter(({ id }) => id !== exceptId)
      : [];
    const sale = offers.find(sold);
    if (sale) return { blocker: "sold", offer_id: sale.id };
    const live = offers.find(active);
    if (live) return { blocker: "active", offer_id: live.id };
    if (offers.length) return { blocker: "ghosted", offer_id: offers[0].id };
    return { blocker: null, offer_id: null };
  }

  function assertCanEnable(serviceId) {
    const offers = repo.blockingOffers(serviceId);
    if (offers.some(active) && offers.length > 1)
      conflict(
        "Diese Dienstleistung hat bereits mehrere laufende oder konkurrierende Angebote.",
      );
  }

  // Both creation paths and reactivation run this under the write lock.
  function assertCanOffer(serviceId, count, exceptId) {
    // Archived services still allow work on existing, unarchived offers.
    const service = requireRecord("services", serviceId, !exceptId);
    if (!service.exclusive) return;
    const { blocker } = blockerFor(service, exceptId);
    if (blocker === "sold") conflict(soldMessage);
    if (blocker === "ghosted")
      conflict("Bitte das als Ghosted markierte Angebot zuerst freigeben.");
    if (blocker || count > 1)
      conflict(
        "Eine exklusive Dienstleistung kann nur einem Kunden gleichzeitig angeboten werden.",
      );
  }

  function consumeReservation(serviceId, customerId, employeeId) {
    requireRecord("customers", customerId, true);
    const reservation = repo.removeServiceReservation(serviceId, customerId);
    if (employeeId !== undefined) return contact(employeeId, customerId);
    if (!reservation?.primary_employee_id) return null;
    const person = repo.get("employees", reservation.primary_employee_id);
    return person?.customer_id === customerId && !person.archived_at
      ? person.id
      : null;
  }

  function suggestions(serviceId) {
    const customers = new Map();
    for (const { customer_id, customer_name, tag } of repo.matchingCustomerTags(
      serviceId,
    )) {
      if (!customers.has(customer_id))
        customers.set(customer_id, {
          customer_id,
          customer_name,
          shared_tags: [],
        });
      customers.get(customer_id).shared_tags.push(tag);
    }
    return [...customers.values()].sort(
      (a, b) => b.shared_tags.length - a.shared_tags.length,
    );
  }

  function serviceOutreach(serviceId) {
    const service = requireRecord("services", serviceId);
    const { blocker, offer_id } = blockerFor(service);
    const queue = repo
      .serviceReservations(serviceId)
      .map(({ position, ...item }) => item);
    return {
      service_id: serviceId,
      exclusive: service.exclusive,
      queue,
      suggestions:
        blocker === "sold" || blocker === "archived"
          ? []
          : suggestions(serviceId),
      next: service.exclusive && !blocker ? (queue[0] ?? null) : null,
      blocker,
      offer_id,
    };
  }

  function change(serviceId, callback) {
    return transaction(db, () => {
      callback(requireRecord("services", serviceId, true));
      return serviceOutreach(serviceId);
    });
  }

  return {
    assertCanEnable,
    assertCanOffer,
    consumeReservation,
    methods: {
      serviceOutreach,
      addServiceReservation(serviceId, data) {
        allowedKeys(data, ["customer_id", "primary_employee_id"]);
        return change(serviceId, (service) => {
          if (blockerFor(service).blocker === "sold") conflict(soldMessage);
          const customerId = uuid(data.customer_id, "customer_id");
          requireRecord("customers", customerId, true);
          const person =
            data.primary_employee_id == null
              ? null
              : contact(
                  uuid(data.primary_employee_id, "primary_employee_id"),
                  customerId,
                );
          if (repo.contactedOrReserved(serviceId, customerId))
            throw new AppError(
              409,
              "reservation_conflict",
              "Dieser Kunde wurde bereits kontaktiert oder vorgemerkt.",
            );
          repo.addServiceReservation(serviceId, customerId, person);
        });
      },
      removeServiceReservation(serviceId, customerId) {
        uuid(customerId, "customer_id");
        return change(serviceId, () => {
          if (!repo.removeServiceReservation(serviceId, customerId))
            throw new AppError(404, "not_found", "Datensatz nicht gefunden.");
        });
      },
      reorderServiceReservations(serviceId, data) {
        allowedKeys(data, ["customer_ids"]);
        const ids = data.customer_ids;
        if (!Array.isArray(ids))
          invalid("Bitte eine Liste von Kunden-IDs angeben.", "customer_ids");
        const remaining = new Set(ids.map((id) => uuid(id, "customer_ids")));
        return change(serviceId, () => {
          const queue = repo.serviceReservations(serviceId);
          if (
            queue.length !== ids.length ||
            !queue.every((row) => remaining.delete(row.customer_id))
          )
            throw new AppError(
              409,
              "reservation_conflict",
              "Die Vormerkliste hat sich geändert. Bitte neu laden.",
            );
          // Reuse visible slots so restoring an archived customer preserves its place.
          ids.forEach((id, index) =>
            repo.setReservationPosition(serviceId, id, queue[index].position),
          );
        });
      },
      releaseServiceGhost(serviceId, data) {
        allowedKeys(data, ["offer_id"]);
        const offerId = uuid(data.offer_id, "offer_id");
        return change(serviceId, (service) => {
          const { blocker, offer_id } = blockerFor(service);
          if (blocker !== "ghosted" || offer_id !== offerId)
            throw new AppError(
              409,
              "ghost_conflict",
              "Dieses Angebot kann nicht freigegeben werden. Bitte neu laden.",
            );
          repo.releaseServiceGhost(offerId);
        });
      },
    },
  };
}
