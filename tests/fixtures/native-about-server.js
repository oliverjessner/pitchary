import { randomBytes } from "node:crypto";
import { buildApp } from "../../src/server/app.js";

const token = randomBytes(32).toString("hex");
const app = await buildApp({
  databasePath: ":memory:",
  desktopToken: token,
  financeOptions: { watchEnabled: false },
  customerLogoOptions: { discover: async () => null },
});
app.appSettings.saveAppearance({ theme: "light" });
const gate = Promise.withResolvers();
app.addHook("onRequest", async (request) => {
  if (request.url === "/js/app.js") await gate.promise;
});
app.post("/__native/release", async () => {
  gate.resolve();
  return { ok: true };
});
let closing;
function stop() {
  gate.resolve();
  closing ??= app.close().then(() => process.exit(0));
  return closing;
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
process.stdin.on("end", stop);
process.stdin.on("data", stop);
process.stdin.resume();
const address = await app.listen({ host: "127.0.0.1", port: 0 });
process.stdout.write(
  JSON.stringify({ url: `${address}/?desktop_token=${token}` }) + "\n",
);
