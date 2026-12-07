import { allowedKeys, choice, invalid } from "./validation.js";

export function createAppSettings(db, { clock = () => new Date() } = {}) {
  const get = () => ({
    language: db.prepare("SELECT language FROM app_settings WHERE id=1").get()
      .language,
  });
  const appearance = () => ({
    theme: db.prepare("SELECT theme FROM app_settings WHERE id=1").get().theme,
  });
  return {
    get,
    appearance,
    saveAppearance(input) {
      if (!input || typeof input !== "object" || Array.isArray(input))
        invalid("Einstellungen müssen als Objekt angegeben werden.");
      allowedKeys(input, ["theme"]);
      const theme =
        input.theme === null && Object.hasOwn(input, "theme")
          ? null
          : choice(
              Object.hasOwn(input, "theme") ? input.theme : undefined,
              ["light", "dark"],
              "theme",
            );
      db.prepare("UPDATE app_settings SET theme=?,updated_at=? WHERE id=1").run(
        theme,
        new Date(clock()).toISOString(),
      );
      return appearance();
    },
    save(input) {
      if (!input || typeof input !== "object" || Array.isArray(input))
        invalid("Einstellungen müssen als Objekt angegeben werden.");
      allowedKeys(input, ["language"]);
      const language = choice(
        Object.hasOwn(input, "language") ? input.language : undefined,
        ["de", "en"],
        "language",
      );
      db.prepare(
        "UPDATE app_settings SET language=?,updated_at=? WHERE id=1",
      ).run(language, new Date(clock()).toISOString());
      return get();
    },
  };
}
