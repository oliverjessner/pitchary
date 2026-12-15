import { access, constants, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { invalid, text } from "./validation.js";

export async function financeFolder(value, field, { writable = false } = {}) {
  const supplied = text(value, field, { max: 4000 });
  if (!supplied) return "";
  const expanded = supplied.startsWith("~/")
    ? path.join(homedir(), supplied.slice(2))
    : supplied;
  if (!path.isAbsolute(expanded))
    invalid("Bitte einen absoluten Ordnerpfad eingeben.", field);
  try {
    const resolved = await realpath(expanded);
    if (!(await stat(resolved)).isDirectory()) throw new Error("not directory");
    if (writable) await access(resolved, constants.W_OK);
    return resolved;
  } catch {
    invalid("Dieser Ordner ist nicht erreichbar.", field);
  }
}
