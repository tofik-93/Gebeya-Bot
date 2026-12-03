import { type Key, type Params, tr } from "./i18n/index.js";

/**
 * An error meant to be shown to the user. It carries a translation key, so it is shown in the
 * user's language; its message is the English text (for logs and tests).
 */
export class UserError extends Error {
  constructor(
    readonly key: Key,
    readonly params?: Params,
  ) {
    super(tr("en", key, params));
    this.name = "UserError";
  }
}
