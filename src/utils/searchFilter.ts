/**
 * Filters `items` by whitespace-separated, case-insensitive substrings against
 * each item's pre-lowercased search text.
 */
export function filterBySearchTerms<T>(
  items: readonly T[],
  query: string,
  getSearchText: (item: T) => string
): T[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return items as T[];
  const terms = trimmed.split(/\s+/);
  return items.filter((item) => {
    const hay = getSearchText(item);
    return terms.every((term) => hay.includes(term));
  });
}
