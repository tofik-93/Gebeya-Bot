// Product categories and search. Shops are small, so this works on the product list in memory;
// that also makes search case-insensitive for Amharic and other non-Latin text.
import type { Product } from "./db/repo.js";

export interface CategoryCount {
  name: string;
  count: number;
}

/** The most results a search shows. */
export const MAX_RESULTS = 20;

function fold(text: string): string {
  return text.toLocaleLowerCase().normalize("NFC");
}

/** The categories used by these products, with how many products each has, sorted by name. */
export function categoriesOf(products: Pick<Product, "category">[]): CategoryCount[] {
  const counts = new Map<string, number>();
  for (const p of products) if (p.category) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Products in a category; null = products with no category. */
export function inCategory<P extends Pick<Product, "category">>(products: P[], category: string | null): P[] {
  return products.filter((p) => (p.category ?? null) === category);
}

/** The spelling already used in the shop when the owner types a category in another case ("drinks" → "Drinks"). */
export function matchCategory(existing: string[], typed: string): string {
  return existing.find((c) => fold(c) === fold(typed)) ?? typed;
}

/** Products whose name or category contains every word of the query, any case. */
export function searchProducts<P extends Pick<Product, "name" | "category">>(products: P[], query: string): P[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return products
    .filter((p) => {
      const text = fold(`${p.name} ${p.category ?? ""}`);
      return words.every((w) => text.includes(w));
    })
    .slice(0, MAX_RESULTS);
}
