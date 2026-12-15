import { readdir } from "node:fs/promises";
// Navigation tabs and overflow pages are determined by the actual capture.
const directory = "src-tauri/screenshots";
const files = await readdir(new URL("../" + directory + "/", import.meta.url));
for (const file of files.sort())
  if (file.endsWith(".png"))
    console.log(file.slice(0, -4), directory + "/" + file);
