import metadata from "../../package.json" with { type: "json" };

export const applicationVersion = metadata.version;

// Browser/server metadata. Desktop windows supply their name and version from
// Tauri at document start, so an independently bundled backend cannot mask them.
export const applicationInfo = Object.freeze({
  appName: "Pitchary",
  version: applicationVersion,
  description: "Kunden, Angebote und Finanzen lokal verwalten.",
  author: "Oliver Jessner",
  license: metadata.license,
  website: metadata.author.url,
  sourceCode: metadata.repository.url
    .replace(/^git\+/, "")
    .replace(/\.git$/, ""),
});
