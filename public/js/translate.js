import english from "./locales/en.js";
import errors from "./locales/errors.js";
import messages from "./locales/messages.js";
import pdf from "./locales/pdf.js";

const { createInstance } = await import(
  typeof window === "undefined" ? "i18next" : "/vendor/i18next.js"
);

const locales = { de: "de-AT", en: "en-GB" };
export const languages = Object.freeze(Object.keys(locales));
const languageFor = (language) =>
  languages.includes(language) ? language : "de";
export const localeFor = (language) => locales[languageFor(language)];
const numbers = Object.fromEntries(
  languages.map((language) => [
    language,
    new Intl.NumberFormat(localeFor(language)),
  ]),
);

// Older messages use the German text as their key, including punctuation.
const german = Object.fromEntries(
  Object.keys(english).map((key) => [key, key]),
);
const i18n = createInstance();
await i18n.init({
  lng: "de",
  fallbackLng: "de",
  supportedLngs: languages,
  ns: ["translation", "pdf"],
  defaultNS: "translation",
  resources: {
    de: { translation: { ...german, ...messages.de }, pdf: pdf.de },
    en: { translation: { ...english, ...messages.en }, pdf: pdf.en },
  },
  keySeparator: false,
  nsSeparator: false,
  interpolation: {
    prefix: "{",
    suffix: "}",
    // Consumers write text nodes, PDF text or JSON, never HTML.
    escapeValue: false,
    skipOnVariables: true,
  },
  missingInterpolationHandler: (_, match) => match[0],
});

// The server handles different languages concurrently. Keep language and
// interpolation values local to each call, separate from i18next options.
export function translate(key, language, parameters = {}) {
  const lng = languageFor(language);
  const count = parameters.count;
  const numeric = typeof count === "number";
  return i18n.t(key, {
    lng,
    nest: false,
    ...(numeric ? { count } : {}),
    replace: numeric
      ? { ...parameters, count: numbers[lng].format(count) }
      : parameters,
  });
}

export const invoiceTranslator = (language) =>
  i18n.getFixedT(languageFor(language), "pdf");

const patterns = Object.keys(errors)
  .filter((source) => /\{[a-zA-Z][\w]*\}/.test(source))
  .map((source) => {
    const keys = [];
    const escaped = source
      .split(/(\{[a-zA-Z][\w]*\})/g)
      .map((part) => {
        if (/^\{[a-zA-Z][\w]*\}$/.test(part)) {
          keys.push(part.slice(1, -1));
          return "(.*?)";
        }
        return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      })
      .join("");
    return { source, keys, pattern: new RegExp("^" + escaped + "$", "s") };
  });

// For controlled server messages whose placeholders have already been filled.
export function translateMessage(message, language) {
  if (typeof message !== "string" || language !== "en") return message;
  if (Object.hasOwn(errors, message)) return translate(message, language);
  for (const { source, keys, pattern } of patterns) {
    const match = pattern.exec(message);
    if (match)
      return translate(
        source,
        language,
        Object.fromEntries(keys.map((key, index) => [key, match[index + 1]])),
      );
  }
  return message;
}
