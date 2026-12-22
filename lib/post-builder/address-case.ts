/**
 * Bright sends addresses in capitals ("211 S WILLIAM COOK BOULEVARD").
 * Rewrites those as "211 S William Cook Boulevard" and leaves anything that
 * already has lower case alone.
 */
export function fixAllCaps(s: string): string {
  if (!/[A-Z]{2}/.test(s) || /[a-z]/.test(s)) return s;
  return s
    .toLowerCase()
    .replace(/(^|[^a-z0-9'])([a-z])/g, (_m, pre: string, c: string) => pre + c.toUpperCase())
    .replace(/\b(Ne|Nw|Se|Sw|Ii|Iii|Iv)\b/g, (m) => m.toUpperCase());
}
