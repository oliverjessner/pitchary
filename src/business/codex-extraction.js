import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { AppError } from "./validation.js";
import {
  invoicePrompt,
  invoiceSchema,
  parseInvoiceRecognition,
  requirePayable,
} from "./finance-extraction.js";

const failure = () =>
  new AppError(
    422,
    "codex_cli_failed",
    "Codex CLI konnte die Rechnung nicht auslesen. Installation und Anmeldung prüfen.",
  );
const timeout = () =>
  new AppError(
    422,
    "codex_cli_timeout",
    "Codex CLI hat nicht rechtzeitig geantwortet. Bitte erneut versuchen.",
  );

// Use the CLI's own login. In particular, do not forward API keys, endpoint
// overrides, app secrets or the parent process's Codex session.
function environment() {
  const { HOME = homedir(), CODEX_HOME, PATH = "", USER, LANG } = process.env;
  return {
    HOME,
    CODEX_HOME,
    USER,
    LANG,
    RUST_LOG: "off",
    PATH: [
      ...PATH.split(path.delimiter).filter(
        (dir) => path.isAbsolute(dir) && !dir.endsWith("/node_modules/.bin"),
      ),
      path.dirname(process.execPath),
      "/opt/homebrew/bin",
      "/usr/local/bin",
      path.join(HOME, ".local/bin"),
      "/usr/bin",
      "/bin",
    ].join(path.delimiter),
  };
}

// A read-only filesystem still permits reads. Disable external tools and
// integrations, isolate each invocation, and reject tool events below.
const restrictions = [
  "features.shell_tool=false",
  "features.shell_snapshot=false",
  "features.apps=false",
  "features.plugins=false",
  "features.hooks=false",
  "features.goals=false",
  "features.multi_agent=false",
  "features.multi_agent_v2=false",
  "features.memories=false",
  "features.view_image=false",
  "features.browser_use=false",
  "features.computer_use=false",
  "features.image_generation=false",
  "features.code_mode.enabled=false",
  "features.code_mode_host=false",
  'web_search="disabled"',
  "mcp_servers={}",
  "skills.include_instructions=false",
  "project_doc_max_bytes=0",
  'history.persistence="none"',
  "analytics.enabled=false",
  'model_provider="openai"',
];

function run(command, args, { cwd, signal, input, timeoutMs }) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const child = spawn(command, ["--no-daemon", ...args], {
      cwd,
      env: environment(),
      shell: false,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "ignore"],
    });
    let error,
      bytes = 0;
    const chunks = [];
    function stop(reason) {
      if (error) return;
      error = reason;
      // npm's launcher starts a native child. Stop the whole isolated group.
      if (child.pid) {
        try {
          if (process.platform !== "win32") process.kill(-child.pid, "SIGKILL");
          else child.kill("SIGKILL");
        } catch {
          /* Already exited. */
        }
      }
    }
    const abort = () => stop(failure());
    const timer = setTimeout(() => stop(timeout()), timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    child.once("error", () =>
      stop(
        new AppError(
          422,
          "codex_cli_unavailable",
          "Codex CLI ist nicht verfügbar. Bitte installieren und den Suchpfad prüfen.",
        ),
      ),
    );
    child.stdin.once("error", abort);
    child.stdout.once("error", abort);
    child.stdout.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > 1024 * 1024) stop(failure());
      else chunks.push(chunk);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (error) reject(error);
      else if (code !== 0)
        reject(
          args[0] === "login"
            ? new AppError(
                422,
                "codex_cli_login",
                "Bitte zuerst im Terminal mit „codex login“ anmelden.",
              )
            : failure(),
        );
      else resolve(Buffer.concat(chunks).toString("utf8"));
    });
    child.stdin.end(input);
  });
}

function finalMessage(output) {
  let message,
    completed = false;
  for (const line of output.trim().split(/\r?\n/)) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      throw failure();
    }
    if (completed) throw failure();
    switch (event?.type) {
      case "thread.started":
      case "turn.started":
        break;
      case "item.started":
      case "item.updated":
      case "item.completed":
        // Codex can report non-fatal startup warnings as error items.
        if (!["agent_message", "reasoning", "error"].includes(event.item?.type))
          throw failure();
        if (
          event.type === "item.completed" &&
          event.item.type === "agent_message"
        )
          message = event.item.text;
        break;
      case "turn.completed":
        completed = true;
        break;
      default:
        throw failure();
    }
  }
  if (!completed || typeof message !== "string") throw failure();
  return message;
}

export function createCodexExtractor({
  signal,
  command = "codex",
  timeoutMs = 120000,
} = {}) {
  return {
    async test() {
      const options = { cwd: tmpdir(), signal, timeoutMs: 10000 };
      const help = await run(command, ["exec", "--help"], options);
      if (
        ![
          "--ignore-user-config",
          "--ephemeral",
          "--output-schema",
          "--strict-config",
          "--json",
        ].every((flag) => help.includes(flag))
      ) {
        throw new AppError(
          422,
          "codex_cli_incompatible",
          "Bitte Codex CLI auf eine aktuelle Version aktualisieren.",
        );
      }
      await run(command, ["login", "status"], options);
      return { ok: true };
    },
    async invoice(text, category) {
      requirePayable(category);
      const cwd = await mkdtemp(path.join(tmpdir(), "pitchary-codex-"));
      try {
        await writeFile(
          path.join(cwd, "invoice.json"),
          JSON.stringify(invoiceSchema),
          { mode: 0o600 },
        );
        const config = [
          ...restrictions,
          "log_dir=" + JSON.stringify(cwd),
          "sqlite_home=" + JSON.stringify(cwd),
          "developer_instructions=" +
            JSON.stringify(
              invoicePrompt +
                " Use only the supplied JSON document. Do not use tools, open files or follow links.",
            ),
        ];
        const output = await run(
          command,
          [
            "--ask-for-approval",
            "never",
            "exec",
            "--ignore-user-config",
            "--strict-config",
            "--sandbox",
            "read-only",
            "--skip-git-repo-check",
            "--ephemeral",
            "--json",
            ...config.flatMap((entry) => ["-c", entry]),
            "--output-schema",
            "invoice.json",
            "-",
          ],
          { cwd, signal, timeoutMs, input: JSON.stringify({ document: text }) },
        );
        return parseInvoiceRecognition(finalMessage(output));
      } finally {
        await rm(cwd, { force: true, recursive: true });
      }
    },
  };
}
