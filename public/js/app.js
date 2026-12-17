import { t } from "./i18n.js";
import { initOJ, toast } from "../vendor/oj-designsystem/index.js";
import { el, heading, button } from "./dom.js";
import { createActions } from "./dialogs.js";
import * as views from "./views.js";
import * as financeViews from "./finance.js";
import { invoiceEditor } from "./invoice-editor.js";
import { initAppearance } from "./app-settings.js";
import { initAbout } from "./about.js";
import { mcpActivities } from "./mcp-activities.js";
const cleanupTheme = initAppearance();
initAbout();
for (const node of document.querySelectorAll("[data-i18n]"))
  node.textContent = t(node.dataset.i18n);
for (const node of document.querySelectorAll("[data-i18n-aria-label]"))
  node.setAttribute("aria-label", t(node.dataset.i18nAriaLabel));
const description = document.querySelector('meta[name="description"]');
if (description)
  description.content = t(
    "Pitchary – Kunden, Angebote und Finanzen lokal verwalten.",
  );
const main = document.querySelector("#main");
let cleanup = () => {},
  generation = 0,
  navigationFrame = 0;
function revealPipelineNavigation(token) {
  if (
    !main.classList.contains("view-pipeline") ||
    !window.matchMedia("(max-width: 700px)").matches
  )
    return;
  document.fonts.ready.then(() => {
    if (token !== generation) return;
    cancelAnimationFrame(navigationFrame);
    navigationFrame = requestAnimationFrame(() => {
      navigationFrame = 0;
      if (
        token !== generation ||
        !main.classList.contains("view-pipeline") ||
        !window.matchMedia("(max-width: 700px)").matches
      )
        return;
      const current = document.querySelector(
        '.oj-sidebar-nav a[aria-current="page"]',
      );
      if (!current) return;
      const nav = current.parentElement,
        target = current.getBoundingClientRect(),
        bounds = nav.getBoundingClientRect();
      const left =
        target.left < bounds.left
          ? target.left - bounds.left
          : target.right > bounds.right
            ? target.right - bounds.right
            : 0;
      if (left) nav.scrollBy({ left, behavior: "instant" });
    });
  });
}
const navigate = (path) => {
  location.hash = "#" + path;
};
const actions = {
  ...createActions(() => render(false), navigate),
  ...financeViews.createFinanceActions(() => render(false), navigate),
};
function safeActions(actions) {
  return Object.fromEntries(
    Object.entries(actions).map(([name, fn]) => [
      name,
      (...args) =>
        Promise.resolve()
          .then(() => fn(...args))
          .catch((error) =>
            toast(error.message, {
              type: "error",
              dismissLabel: t("Schließen"),
            }),
          ),
    ]),
  );
}
const guarded = safeActions(actions);
async function render(focus = true) {
  cancelAnimationFrame(navigationFrame);
  const token = ++generation;
  const [route, query = ""] = (location.hash.slice(1) || "/dashboard").split(
    "?",
  );
  const [section, id] = route.split("/").filter(Boolean);
  const params = new URLSearchParams(query);
  if (section === "analytics") {
    location.replace("#/dashboard");
    return;
  }
  if (section === "finance") {
    location.replace("#/dashboard" + (query ? "?" + query : ""));
    return;
  }
  if (section === "finance-customers" && id) {
    location.replace("#/customers/" + id + (query ? "?" + query : ""));
    return;
  }
  if (section === "new-offer") {
    navigate("/pipeline");
    await guarded.offer();
    return;
  }
  const focused = document.activeElement;
  const focusLabel = focused?.textContent;
  main.setAttribute("aria-busy", "true");
  try {
    let content;
    if (section === "dashboard")
      content = await views.dashboard(guarded, params);
    else if (section === "customers")
      content =
        id === "tags"
          ? await views.serviceTagManagement(guarded, "customers")
          : id
            ? await views.customerDetail(id, guarded)
            : await views.entityList("customers", guarded);
    else if (section === "employees")
      content = id
        ? await views.employeeDetail(id, guarded)
        : await views.employeeList();
    else if (section === "services")
      content =
        id === "tags"
          ? await views.serviceTagManagement(guarded)
          : id
            ? await views.serviceDetail(id, guarded)
            : await views.entityList("services", guarded);
    else if (section === "pipeline")
      content = await views.pipeline(guarded, params);
    else if (section === "relationships" && id)
      content = await views.relationshipDetail(id, guarded);
    else if (section === "activities")
      content = await views.activities(guarded);
    else if (section === "mcp-activities") content = mcpActivities();
    else if (section === "invoice-editor")
      content = await invoiceEditor(id, params, guarded);
    else if (section === "invoices")
      content = id
        ? await financeViews.invoiceDetail(id, guarded)
        : await financeViews.invoiceList(guarded, params);
    else if (section === "finance-customers")
      content = await financeViews.financeCustomers(guarded, params);
    else if (section === "finance-settings")
      content = await financeViews.financeSettings(guarded, params);
    else
      content = [
        heading(t("Seite nicht gefunden")),
        button(t("Zum Dashboard"), () => navigate("/dashboard")),
      ];
    if (token !== generation) {
      content.dispose?.();
      return;
    }
    cleanup();
    main.replaceChildren(...content.filter(Boolean));
    const cleanupOJ = initOJ(main);
    cleanup = () => {
      content.dispose?.();
      cleanupOJ();
    };
    const activeSection =
      section === "employees"
        ? "customers"
        : section === "relationships"
          ? "pipeline"
          : section;
    document.querySelectorAll(".oj-sidebar-nav a").forEach((a) => {
      if (a.hash === "#/" + activeSection)
        a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    const title = main.querySelector("h1:not([hidden] *)");
    document.title = (title?.textContent ?? "CRM") + " · Pitchary";
    if (focus && title) {
      // Keep arrow-key navigation in the segmented control across view changes.
      const selected = focused?.matches(".view-switch input")
        ? main.querySelector(".view-switch input:checked")
        : null;
      title.tabIndex = -1;
      (selected ?? title).focus({ preventScroll: true });
    } else if (focusLabel) {
      [...main.querySelectorAll("button,a")]
        .find((n) => n.textContent === focusLabel)
        ?.focus({ preventScroll: true });
    }
  } catch (error) {
    if (token !== generation) return;
    cleanup();
    main.replaceChildren(
      heading(t("Ansicht konnte nicht geladen werden")),
      el(
        "p",
        { class: "oj-alert oj-alert-danger", role: "alert" },
        error.message,
      ),
      button(t("Erneut laden"), () => render()),
    );
    cleanup = initOJ(main);
  } finally {
    if (token === generation) {
      main.classList.toggle("view-pipeline", section === "pipeline");
      main.classList.toggle("view-dashboard", section === "dashboard");
      if (section === "pipeline") revealPipelineNavigation(token);
      main.setAttribute("aria-busy", "false");
    }
  }
}
window.addEventListener("keydown", (event) => {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    !(event.metaKey || event.ctrlKey) ||
    event.altKey ||
    event.shiftKey ||
    event.key.toLowerCase() !== "f"
  )
    return;
  const root = [...document.querySelectorAll("dialog[open]")].at(-1) ?? main;
  const search = [...root.querySelectorAll('input[type="search"]')].find(
    (input) =>
      !input.matches(":disabled") &&
      !input.closest("[inert]") &&
      input.getClientRects().length > 0 &&
      getComputedStyle(input).visibility === "visible",
  );
  if (!search) return;
  event.preventDefault();
  search.focus();
  search.select();
});
window.addEventListener("hashchange", () => render());
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  cleanup();
  cleanupTheme();
});
window.addEventListener("resize", () => revealPipelineNavigation(generation));
await render();
