import type { en } from "./en.js";

export type Key = keyof typeof en;
/** Every language must provide every key that English has. */
export type Messages = Record<Key, string>;
export type Params = Record<string, string | number>;
