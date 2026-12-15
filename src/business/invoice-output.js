import { closeSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AppError } from "./validation.js";

// Write only after the draft, number and parties have been rechecked. An
// exclusive create protects existing PDFs, including on case-insensitive disks.
export function commitInvoice(finance, folder, write) {
  let created;
  function copy(name, pdf) {
    if (!folder) return;
    try {
      const stem = path.basename(name, ".pdf");
      for (let n = 0; ; n++) {
        const file = path.join(folder, n ? `${stem} (${n}).pdf` : name);
        let fd;
        try {
          fd = openSync(file, "wx", 0o600);
        } catch (error) {
          if (error.code === "EEXIST" && n < 999) continue;
          throw error;
        }
        created = file;
        try {
          writeFileSync(fd, pdf);
        } finally {
          closeSync(fd);
        }
        return;
      }
    } catch {
      throw new AppError(
        422,
        "invoice_pdf_folder",
        "Das Rechnungs-PDF konnte nicht gespeichert werden. Bitte den PDF-Ordner in den Einstellungen prüfen.",
      );
    }
  }
  try {
    return finance.importTransaction(() => write(copy));
  } catch (error) {
    // Includes partial writes and a failed SQLite COMMIT.
    if (created) {
      try {
        unlinkSync(created);
      } catch (cleanupError) {
        if (cleanupError.code !== "ENOENT") throw cleanupError;
      }
    }
    throw error;
  }
}
