import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase, projectRoot } from "../database/database.js";
import { createCRM } from "../business/crm.js";
import { AppError } from "../business/validation.js";
import { registerAPI } from "../api/routes.js";
import { createFinance } from "../business/finance.js";
import { createFinanceSettings } from "../business/finance-settings.js";
import { createInvoiceProcessor } from "../business/invoice-processor.js";
import { registerFinanceAPI } from "../api/finance-routes.js";
import { registerFinanceProcessingAPI } from "../api/finance-processing-routes.js";
import { createCustomerMerge } from "../business/customer-merge.js";
import { registerCustomerAliases } from "../api/customer-aliases.js";
import { createCustomerLogoDiscovery } from "../business/customer-logo-discovery.js";
import { createAppSettings } from "../business/app-settings.js";
import { translateMessage } from "../../public/js/translate.js";
import { createInvoiceCreation } from "../business/invoice-creation.js";
import { registerInvoiceCreationAPI } from "../api/invoice-creation-routes.js";
import { themeBootstrap } from "./theme-bootstrap.js";
import { applicationInfo } from "../config/application.js";
import { registerMCPActionAPI } from "../api/mcp-action-routes.js";

// Expose only the installed, self-contained ES module to the local webview.
const i18nextModule = fileURLToPath(import.meta.resolve("i18next"));

export async function buildApp({
  databasePath,
  db,
  logger = false,
  clock,
  financeOptions = {},
  customerLogoOptions = {},
  desktopToken,
} = {}) {
  const database = db ?? openDatabase(databasePath);
  const app = Fastify({ logger, bodyLimit: 131072 });
  app.decorate("crm", createCRM(database, { clock }));
  app.decorate("appSettings", createAppSettings(database, { clock }));
  const customerLogos = createCustomerLogoDiscovery(
    app.crm,
    customerLogoOptions,
  );
  app.decorate("customerLogoDiscovery", customerLogos);
  app.decorate("database", database);
  const customerMerge = createCustomerMerge(database);
  app.decorate("customerMerge", customerMerge);
  registerCustomerAliases(app, customerMerge);
  const finance = createFinance(database, { clock });
  const settings = createFinanceSettings(database, {
    clock,
    ...financeOptions.settings,
  });
  const processor = createInvoiceProcessor(database, finance, settings, {
    clock,
    ...financeOptions,
  });
  app.decorate("finance", finance);
  app.decorate("financeSettings", settings);
  const invoiceCreation = createInvoiceCreation(database, {
    finance,
    settings,
    clock,
    ...financeOptions.creation,
  });
  app.decorate("invoiceCreation", invoiceCreation);
  app.decorate("invoiceProcessor", processor);
  app.addHook("onReady", async () => processor.start());
  // Abort active CLI processes before Fastify waits for HTTP requests to drain.
  app.addHook("preClose", async () => processor.close());
  app.addHook("onClose", async () => {
    customerLogos.close();
    if (!db) database.close();
  });
  app.addHook("onRequest", async (request, reply) => {
    const host = request.headers.host;
    if (host && !/^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host))
      throw new AppError(
        403,
        "invalid_host",
        "Nur lokale Zugriffe sind erlaubt.",
      );
    const origin = request.headers.origin;
    if (origin && origin !== `http://${host}`)
      throw new AppError(
        403,
        "invalid_origin",
        "Anfragen von fremden Websites sind nicht erlaubt.",
      );
    if (
      !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
      request.headers["sec-fetch-site"] === "cross-site"
    )
      throw new AppError(
        403,
        "invalid_origin",
        "Anfragen von fremden Websites sind nicht erlaubt.",
      );
    reply.header(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    if (desktopToken) {
      if (
        request.method === "GET" &&
        request.url.startsWith("/?desktop_token=") &&
        request.query.desktop_token === desktopToken
      ) {
        reply.header(
          "Set-Cookie",
          `pitchary_desktop=${desktopToken}; HttpOnly; SameSite=Strict; Path=/`,
        );
        return reply.redirect("/");
      }
      const cookies = (request.headers.cookie ?? "").split(/;\s*/);
      if (!cookies.includes(`pitchary_desktop=${desktopToken}`))
        throw new AppError(403, "desktop_session", "Ungültige App-Sitzung.");
    }
    if (request.url.startsWith("/api"))
      reply.header("Cache-Control", "no-store");
  });
  app.setErrorHandler((error, request, reply) => {
    const status = error.status ?? error.statusCode ?? 500;
    const language = /^en\b/i.test(request.headers["accept-language"] ?? "")
      ? "en"
      : "de";
    if (status >= 500) request.log.error(error);
    reply.code(status).send({
      error: {
        code:
          error.code ??
          (error.validation ? "invalid_request" : "internal_error"),
        message: translateMessage(
          status >= 500
            ? "Interner Fehler. Bitte Serverprotokoll prüfen."
            : error.message,
          language,
        ),
        ...(error.fields
          ? {
              fields: Object.fromEntries(
                Object.entries(error.fields).map(([key, value]) => [
                  key,
                  translateMessage(value, language),
                ]),
              ),
            }
          : {}),
        ...(error.validation ? { details: error.validation } : {}),
      },
    });
  });
  await registerAPI(app, app.crm);
  registerMCPActionAPI(app, database);
  app.get("/api/app-info", () => applicationInfo);
  app.get("/api/settings", () => app.appSettings.get());
  app.patch("/api/settings", (request) => app.appSettings.save(request.body));
  app.get("/api/settings/appearance", () => app.appSettings.appearance());
  app.patch("/api/settings/appearance", (request) =>
    app.appSettings.saveAppearance(request.body),
  );
  app.get("/js/theme-init.js", (_request, reply) =>
    reply
      .type("application/javascript")
      .header("Cache-Control", "no-store")
      .send(themeBootstrap(app.appSettings.appearance().theme)),
  );
  await registerFinanceAPI(app, finance);
  registerInvoiceCreationAPI(app, invoiceCreation);
  await registerFinanceProcessingAPI(app, finance, settings, processor);
  app.get("/vendor/i18next.js", (_request, reply) =>
    reply.sendFile(path.basename(i18nextModule), path.dirname(i18nextModule)),
  );
  await app.register(fastifyStatic, {
    root: path.join(projectRoot, "public"),
    prefix: "/",
    index: "index.html",
  });
  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send({
      error: {
        code: "not_found",
        message: translateMessage(
          "Endpunkt nicht gefunden.",
          /^en\b/i.test(request.headers["accept-language"] ?? "") ? "en" : "de",
        ),
      },
    }),
  );
  return app;
}
