// Translations. To add a language: copy am.ts, translate it, and add it to DICTS and LANG_NAMES.
import { am } from "./am.js";
import { en } from "./en.js";
import type { Key, Messages, Params } from "./types.js";

export type { Key, Params } from "./types.js";

export const LANGS = ["en", "am"] as const;
export type Lang = (typeof LANGS)[number];

const DICTS: Record<Lang, Messages> = { en, am };

/** Shown on the language buttons, each in its own language. */
export const LANG_NAMES: Record<Lang, string> = { en: "🇬🇧 English", am: "🇪🇹 አማርኛ" };

/** Locale used for dates. */
export const LOCALE: Record<Lang, string> = { en: "en-GB", am: "am-ET" };

export function isLang(value: unknown): value is Lang {
  return typeof value === "string" && (LANGS as readonly string[]).includes(value);
}

/** Picks a language from Telegram's language_code when the user has not chosen one. */
export function guessLang(languageCode: string | undefined): Lang {
  return languageCode?.toLowerCase().startsWith("am") ? "am" : "en";
}

export function tr(lang: Lang, key: Key, params?: Params): string {
  const text = DICTS[lang][key] ?? en[key];
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

/** A translate function bound to one language. */
export type T = ((key: Key, params?: Params) => string) & { readonly lang: Lang };

export function translator(lang: Lang): T {
  return Object.assign((key: Key, params?: Params) => tr(lang, key, params), { lang });
}
