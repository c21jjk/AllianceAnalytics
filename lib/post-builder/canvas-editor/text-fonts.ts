/**
 * Font gate for the live Studio canvas (2026-12-22).
 *
 * Fabric measures and wraps text the moment a Textbox is created. If the real
 * font has not downloaded yet it measures with the fallback, caches those
 * widths, and the wrong wrap is baked into the saved post. That is how two
 * Just Listed posts (10/21 and 12/15) went out with "Listed" dropped onto the
 * photo: `document.fonts.ready` resolves when nothing is PENDING, and Allura
 * had never been requested.
 *
 * So: request every font the design uses, at the exact weight and style it
 * uses, wait for them, then drop Fabric's cached widths before measuring.
 * The headless publish render has its own hard gate in headless-render.ts.
 */
import { cache } from "fabric";

export interface FontUse {
  fontFamily?: string | null;
  fontWeight?: string | number | null;
  fontStyle?: string | null;
}

/** First family in a CSS stack, unquoted. */
function primaryFamily(stack: string | null | undefined): string {
  return (stack ?? "")
    .split(",")[0]
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .trim();
}

/** Every text object in a saved Fabric JSON document, groups included. */
export function fontUsesFromFabricJson(json: unknown): FontUse[] {
  const out: FontUse[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const o = node as FontUse & { objects?: unknown };
    if (typeof o.fontFamily === "string") out.push(o);
    if (Array.isArray(o.objects)) o.objects.forEach(walk);
  };
  walk(json);
  return out;
}

/**
 * Load the fonts, waiting at most `timeoutMs`. Never throws.
 *
 * `late` is null when everything arrived in time. Otherwise it settles when the
 * stragglers do, so the caller can re-measure then. It sits inside an object
 * because an async function that returned it directly would wait for it.
 */
export async function loadTextFonts(
  uses: readonly FontUse[],
  timeoutMs = 8_000,
): Promise<{ late: Promise<void> | null }> {
  if (typeof document === "undefined" || !document.fonts) return { late: null };
  const specs = new Set<string>();
  const families = new Set<string>();
  for (const u of uses) {
    const family = primaryFamily(u.fontFamily);
    if (!family) continue;
    families.add(family);
    const style = u.fontStyle === "italic" ? "italic " : "";
    specs.add(`${style}${u.fontWeight || 400} 16px "${family}"`);
  }
  if (specs.size === 0) return { late: null };

  const all = Promise.allSettled(
    [...specs].map((spec) => document.fonts.load(spec)),
  ).then(() => {
    for (const family of families) cache.clearFontCache(family);
  });
  const TIMED_OUT = Symbol("timeout");
  const first = await Promise.race([
    all,
    new Promise<typeof TIMED_OUT>((resolve) =>
      setTimeout(() => resolve(TIMED_OUT), timeoutMs),
    ),
  ]);
  return { late: first === TIMED_OUT ? all : null };
}
