import i18n, { type BackendModule, type ResourceKey } from "i18next";
import { initReactI18next } from "react-i18next";

// English ships with the app (it is also the fallback). Every other language is a separate file, downloaded the first
// time it is chosen: together they are ~2.2 MB, which every page used to wait for.
import en from "./locales/en.json";

export const languages = [
  { code: "en", name: "English", nativeName: "English", flag: "🇺🇸", direction: "ltr" as const },
  { code: "ar", name: "Arabic", nativeName: "العربية", flag: "🇸🇦", direction: "rtl" as const },
  { code: "de", name: "German", nativeName: "Deutsch", flag: "🇩🇪", direction: "ltr" as const },
  { code: "es", name: "Spanish", nativeName: "Español", flag: "🇪🇸", direction: "ltr" as const },
  { code: "fr", name: "French", nativeName: "Français", flag: "🇫🇷", direction: "ltr" as const },
  { code: "hi", name: "Hindi", nativeName: "हिन्दी", flag: "🇮🇳", direction: "ltr" as const },
  { code: "it", name: "Italian", nativeName: "Italiano", flag: "🇮🇹", direction: "ltr" as const },
  { code: "ja", name: "Japanese", nativeName: "日本語", flag: "🇯🇵", direction: "ltr" as const },
  { code: "pl", name: "Polish", nativeName: "Polski", flag: "🇵🇱", direction: "ltr" as const },
  { code: "pt", name: "Portuguese", nativeName: "Português", flag: "🇧🇷", direction: "ltr" as const },
  { code: "sv", name: "Swedish", nativeName: "Svenska", flag: "🇸🇪", direction: "ltr" as const },
];

export const RTL_LANGUAGES = ["ar", "he", "fa", "ur"];

const LOCALE_FILES = import.meta.glob<{ default: Record<string, unknown> }>(["./locales/*.json", "!./locales/en.json"]);

type Tree = Record<string, unknown>;
const isTree = (v: unknown): v is Tree => Boolean(v) && typeof v === "object" && !Array.isArray(v);
/** `over` on top of `base`, key by key. */
function merged(base: Tree, over: Tree): Tree {
  const out: Tree = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isTree(v) && isTree(out[k]) ? merged(out[k] as Tree, v) : v;
  return out;
}

/**
 * Loads a language's file when i18next first needs it (changeLanguage waits for it, so no English flashes in between).
 * Translations already added for that language (Admin → Languages, from the database) stay on top of the file's, as
 * they did when every file was bundled. A language without a file (database-only) loads what was added for it.
 */
const fileOf = (lng: string) => LOCALE_FILES[`./locales/${lng}.json`];
const filesIn = new Set<string>();
const lazyLocales: BackendModule = {
  type: "backend",
  init() {},
  read(lng, ns, done) {
    const added = (i18n.getResourceBundle(lng, ns) ?? {}) as Tree;
    const load = fileOf(lng);
    if (!load) return done(null, added as ResourceKey);
    load().then((m) => {
      filesIn.add(lng);
      done(null, merged(m.default, added) as ResourceKey);
    }, (e) => done(e, null));
  },
};

/**
 * Adds a language's translations from the database on top of its file. i18next then counts the language as loaded,
 * so its file (when it has one and it isn't in yet) is fetched now and put underneath.
 */
export function addTranslations(lng: string, translations: Tree) {
  i18n.addResourceBundle(lng, "translation", translations, true, true);
  if (fileOf(lng) && !filesIn.has(lng)) void i18n.reloadResources([lng], ["translation"]);
}

i18n
  .use(lazyLocales)
  .use(initReactI18next)
  .init({
    resources: { en: { translation: en } },
    partialBundledLanguages: true,
    lng: "en",
    fallbackLng: "en",
    debug: false,
    interpolation: {
      escapeValue: false,
    },
    // Re-render when a language's file arrives after the language is already showing (addTranslations: the
    // database's words show at once, the file's underneath them once it is downloaded).
    react: { bindI18n: "languageChanged loaded" },
  });

export default i18n;
