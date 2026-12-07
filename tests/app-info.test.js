import { test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/server/app.js";
import metadata from "../package.json" with { type: "json" };

test("About metadata uses the server package version and canonical public links behind desktop authentication", async (t) => {
  const app = await buildApp({
    databasePath: ":memory:",
    desktopToken: "about-test",
  });
  t.after(() => app.close());
  assert.equal((await app.inject("/api/app-info")).statusCode, 403);
  const response = await app.inject({
    url: "/api/app-info",
    headers: { cookie: "pitchary_desktop=about-test" },
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(response.json(), {
    appName: "Pitchary",
    version: metadata.version,
    description: "Kunden, Angebote und Finanzen lokal verwalten.",
    author: "Oliver Jessner",
    license: metadata.license,
    website: "https://oliverjessner.at",
    sourceCode: "https://github.com/oliverjessner/pitchary",
  });
});
