import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { screenshotHtml } from "./chromium";
import { escapeHtml } from "./listing-html-utils";
import { emitRoundupCover } from "./roundup-cover";
import {
  PLATFORM_DIMENSIONS,
} from "./canvas-editor/types";
import type {
  MultiOHEventInput,
  MultiOHEventProperty,
  PostFormat,
  RoundupType,
} from "./types";

/**
 * Multi-property Open House event-overview renderer.
 *
 * Sits beside V1's `render.ts`. V1 renders a single-listing graphic via a
 * template registry + bound listing data. This module renders the audience-
 * facing "event hero" card that introduces a multi-OH carousel — a polished
 * flyer-style image listing every property (address + time + price) plus the
 * hosting agent's contact info.
 *
 * Why parallel and not a registry entry:
 *   The V1 registry contract is (listing, theme, heroImageDataUri) → HTML.
 *   The event hero takes N properties and a primary agent — a different
 *   shape entirely. Forcing it through the registry would mean fudging a
 *   "fake listing" + smuggling the property list through customizations,
 *   which would tangle the V1 templates with multi-OH concerns. A separate
 *   module keeps both surfaces clean.
 *
 * Flow:
 *   1. Pick the emitter for the requested format (square / portrait / story).
 *   2. The emitter builds a complete <!doctype html> document at the format's
 *      exact pixel dimensions, with all user-controlled strings escaped.
 *   3. Headless Chromium screenshots the document via the shared helper.
 *   4. Upload the PNG to the same `post-builder-renders` bucket V1 uses, under
 *      a `multi_oh_event/{format}/{timestamp}.png` path.
 *   5. Return the public URL + storage path. The caller (the multi-oh
 *      generate route) stitches this into a generated_posts row alongside
 *      the per-property cards rendered through the V1 pipeline.
 */

// ---------------------------------------------------------------------------
// Public surface
// ---------------------------------------------------------------------------

const STORAGE_BUCKET = "post-builder-renders";

export interface MultiOHRenderResult {
  image_url: string;
  image_path: string;
}

/**
 * Render the event-overview hero for a multi-property Open House carousel.
 *
 * Picks the format-specific HTML emitter, screenshots it via headless
 * Chromium, uploads the PNG to Supabase Storage, and returns the public URL
 * plus storage path.
 *
 * Throws on Chromium failure or Storage upload failure with a tagged
 * message so the caller can surface the cause without parsing nested errors.
 */
export async function renderMultiOHEventOverview(
  input: MultiOHEventInput,
): Promise<MultiOHRenderResult> {
  const emitter = pickEmitter(input.format);
  const html = emitter(input);

  const { width, height } = PLATFORM_DIMENSIONS[input.format];

  // why: tag the log label so cold-start traces from this path are easy to
  // grep from V1 single-listing renders sharing the same log channel.
  let pngBytes: Buffer;
  try {
    pngBytes = await screenshotHtml({
      html,
      width,
      height,
      log_label: "multi-oh",
    });
  } catch (e) {
    throw new Error(
      `Multi-OH overview render failed via Chromium: ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
  }

  const supabase = createAdminClient();
  // 2026-08-19 — roundup heroes land in their own storage dirs so a bucket
  // listing reads cleanly; multi-OH keeps its original path untouched.
  const KIND_DIR: Record<RoundupType, string> = {
    open_house: "multi_oh_event",
    under_contract: "uc_roundup",
    price_reduction: "pr_roundup",
    just_listed: "jl_roundup",
    just_sold: "js_roundup",
  };
  const kindDir = KIND_DIR[input.roundup_type ?? "open_house"];
  const path = `${kindDir}/${input.format}/${Date.now()}.png`;
  const { error: uploadError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(path, pngBytes, {
      contentType: "image/png",
      // why: events are typically one-off — a path collision means two posts
      // composed in the same millisecond, which shouldn't happen. If it does
      // we want the upload to fail loudly rather than silently overwrite
      // someone else's render.
      upsert: false,
      cacheControl: "31536000",
    });
  if (uploadError) {
    throw new Error(
      `Multi-OH overview upload to Storage failed: ${uploadError.message}`,
    );
  }

  const { data: pub } = supabase.storage
    .from(STORAGE_BUCKET)
    .getPublicUrl(path);

  return {
    image_url: pub.publicUrl,
    image_path: path,
  };
}

// ---------------------------------------------------------------------------
// Format dispatch
// ---------------------------------------------------------------------------

/**
 * Map the requested PostFormat to its dedicated HTML emitter. Kept as a
 * standalone helper (not a `Record<PostFormat, ...>` constant) so the
 * exhaustiveness check below catches new formats at compile time.
 */
function pickEmitter(
  format: PostFormat,
): (input: MultiOHEventInput) => string {
  switch (format) {
    case "portrait_4x5":
      return emitRoundupCover;
    case "square_1x1":
      // 2026-05-27 — square 1:1 now has a dedicated emitter re-tuned for
      // the shorter frame (was previously falling back to the portrait
      // emitter, which left titles oversized and footers crowded).
      return emitEventOverviewSquare;
    case "story_9x16":
      return emitEventOverviewStory;
    default: {
      // why: exhaustive check — if PostFormat gains a new variant, this
      // line fails to compile and forces a deliberate emitter update.
      const _never: never = format;
      throw new Error(`Unknown PostFormat: ${String(_never)}`);
    }
  }
}

// ---------------------------------------------------------------------------
// 2026-08-19 — per-kind display copy (milestone roundups)
// ---------------------------------------------------------------------------
//
// The hero layout (rows, chips, brand strip, density model) is shared by
// every multi-property event kind; only the words change. One copy table
// keeps the three kinds from drifting apart typographically.

interface EventKindCopy {
  /** Small gold uppercase eyebrow above the headline. */
  eyebrow: string;
  /** Right-hand tag on the brand strip footer. */
  brandTag: string;
  /** Headline when no usable dates exist on any property. */
  fallbackTitle: string;
}

const KIND_COPY: Record<RoundupType, EventKindCopy> = {
  open_house: {
    eyebrow: "Open House Event",
    brandTag: "Open House Event",
    fallbackTitle: "Open House Event",
  },
  under_contract: {
    eyebrow: "Under Contract",
    brandTag: "This Week at Alliance",
    fallbackTitle: "Under Contract This Week",
  },
  price_reduction: {
    eyebrow: "New Price",
    brandTag: "This Week at Alliance",
    fallbackTitle: "New Prices This Week",
  },
  // 2026-10-09 — Just Listed + Just Sold roundups.
  just_listed: {
    eyebrow: "Just Listed",
    brandTag: "This Week at Alliance",
    fallbackTitle: "Just Listed This Week",
  },
  just_sold: {
    eyebrow: "Just Sold",
    brandTag: "This Week at Alliance",
    fallbackTitle: "Just Sold This Week",
  },
};

/** Headline lead per roundup kind (the date range follows it). */
const ROUNDUP_TITLE_LEAD: Record<Exclude<RoundupType, "open_house">, string> = {
  under_contract: "Under Contract",
  price_reduction: "New Price",
  just_listed: "Just Listed",
  just_sold: "Just Sold",
};

function eventKindOf(input: MultiOHEventInput): RoundupType {
  return input.roundup_type ?? "open_house";
}

// ---------------------------------------------------------------------------
// Event-title derivation
// ---------------------------------------------------------------------------

/**
 * Build a deterministic event title from the picked listings' OH dates. The
 * wizard no longer exposes an event-title input (cut 2026-05-28) — this
 * helper is the single source of truth for the headline on the event hero
 * card. Pinned to America/New_York so a server in any timezone bucketed
 * Saturday OHs as Sunday won't slip the headline.
 *
 *   Single day → "Open House — Saturday May 30"
 *   Consecutive multi-day → "Open House — Saturday–Sunday May 30–31"
 *     (handles month spans too: "Saturday–Sunday May 31–June 1")
 *   Non-consecutive → "Open House — May 22 & 24" (each date listed)
 *
 * Returns "Open House Event" as a generic fallback when no oh_start_at is
 * present on any property — defensive against malformed payloads; should
 * never trigger in practice since the wizard only surfaces listings with
 * a scheduled OH.
 */
function deriveEventTitle(
  properties: readonly MultiOHEventProperty[],
): string {
  const TZ = "America/New_York";
  // Bucket dates by their NY-local YYYY-MM-DD so we don't double-count a
  // property with two OH sessions on the same calendar day.
  const byDay = new Map<string, Date>();
  for (const p of properties) {
    if (!p.oh_start_at) continue;
    const d = new Date(p.oh_start_at);
    if (Number.isNaN(d.getTime())) continue;
    // en-CA yields YYYY-MM-DD which sorts correctly as a string key.
    const key = d.toLocaleDateString("en-CA", { timeZone: TZ });
    if (!byDay.has(key)) byDay.set(key, d);
  }
  if (byDay.size === 0) return "Open House Event";

  const dates = Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, d]) => d);

  // Same-day → "Open House — Saturday May 30"
  if (dates.length === 1) {
    const d = dates[0];
    const dayName = d.toLocaleDateString("en-US", {
      weekday: "long",
      timeZone: TZ,
    });
    const monthDay = d.toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      timeZone: TZ,
    });
    return `Open House — ${dayName} ${monthDay}`;
  }

  // Consecutive run? Compare day-of-year-equivalent strings to avoid DST
  // gotchas. We already have NY-local YYYY-MM-DD keys for each entry.
  const keys = Array.from(byDay.keys()).sort();
  const consecutive = keys.every((k, i) => {
    if (i === 0) return true;
    const prev = new Date(`${keys[i - 1]}T12:00:00Z`);
    const curr = new Date(`${k}T12:00:00Z`);
    const dayMs = 24 * 60 * 60 * 1000;
    return curr.getTime() - prev.getTime() === dayMs;
  });

  const fmtParts = (d: Date) => ({
    weekday: d.toLocaleDateString("en-US", { weekday: "long", timeZone: TZ }),
    month: d.toLocaleDateString("en-US", { month: "long", timeZone: TZ }),
    day: d.toLocaleDateString("en-US", { day: "numeric", timeZone: TZ }),
  });

  if (consecutive) {
    const first = fmtParts(dates[0]);
    const last = fmtParts(dates[dates.length - 1]);
    const dateRange =
      first.month === last.month
        ? `${first.month} ${first.day}–${last.day}`
        : `${first.month} ${first.day}–${last.month} ${last.day}`;
    return `Open House — ${first.weekday}–${last.weekday} ${dateRange}`;
  }

  // Non-consecutive — list each date.
  const parts = dates.map((d) =>
    d.toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      timeZone: TZ,
    }),
  );
  if (parts.length === 2) return `Open House — ${parts[0]} & ${parts[1]}`;
  const head = parts.slice(0, -1).join(", ");
  const tail = parts[parts.length - 1];
  return `Open House — ${head} & ${tail}`;
}

/**
 * 2026-08-19 — headline for the roundup kinds. Derives a date range from
 * the properties' `event_date` stamps (status change / price cut):
 *
 *   Same day        → "Under Contract — August 15"
 *   Range, same mo. → "Under Contract — August 12–18"
 *   Range, cross-mo → "Under Contract — July 30–August 4"
 *   No dates        → KIND_COPY fallback ("Under Contract This Week")
 *
 * Headline noun is intentionally the eyebrow-free milestone phrase — the
 * eyebrow above it already says the kind, so the date range is the news.
 */
function deriveRoundupTitle(
  kind: Exclude<RoundupType, "open_house">,
  properties: readonly MultiOHEventProperty[],
): string {
  const TZ = "America/New_York";
  const lead = ROUNDUP_TITLE_LEAD[kind];
  const dates: Date[] = [];
  for (const p of properties) {
    if (!p.event_date) continue;
    const d = new Date(p.event_date);
    if (Number.isNaN(d.getTime())) continue;
    dates.push(d);
  }
  if (dates.length === 0) return KIND_COPY[kind].fallbackTitle;
  dates.sort((a, b) => a.getTime() - b.getTime());
  const first = dates[0];
  const last = dates[dates.length - 1];
  const fmt = (d: Date, withMonth: boolean) =>
    withMonth
      ? d.toLocaleDateString("en-US", {
          month: "long",
          day: "numeric",
          timeZone: TZ,
        })
      : d.toLocaleDateString("en-US", { day: "numeric", timeZone: TZ });
  const firstKey = first.toLocaleDateString("en-CA", { timeZone: TZ });
  const lastKey = last.toLocaleDateString("en-CA", { timeZone: TZ });
  if (firstKey === lastKey) return `${lead} — ${fmt(first, true)}`;
  const sameMonth = firstKey.slice(0, 7) === lastKey.slice(0, 7);
  return sameMonth
    ? `${lead} — ${fmt(first, true)}–${fmt(last, false)}`
    : `${lead} — ${fmt(first, true)}–${fmt(last, true)}`;
}

/** Kind-aware title dispatch used by every emitter. */
function deriveTitleForKind(
  kind: RoundupType,
  properties: readonly MultiOHEventProperty[],
): string {
  return kind === "open_house"
    ? deriveEventTitle(properties)
    : deriveRoundupTitle(kind, properties);
}

// ---------------------------------------------------------------------------
// Brand palette + typography (constants used by all three emitters)
// ---------------------------------------------------------------------------
//
// Centralized so a future brand-color tweak only touches this file. These
// mirror the Alliance Gold + Obsessed Grey values referenced in the V1
// primitives, with a softer off-white background since the event overview
// is a "flyer" — light surface with dark type, opposite of V1 where the
// hero photo carries the surface.

const BRAND = {
  gold: "#C9A84C",
  goldDark: "#A88A3C",
  /** Page background — warm off-white, slightly creamier than pure #FCFCFB. */
  surface: "#FBF7EE",
  /** Card / row background, very faint contrast against the surface. */
  surfaceAlt: "#FCFCFB",
  /** Primary text — Obsessed Grey near-black. */
  ink: "#18181B",
  /** Secondary / muted text — used for city-state, hosted-by, and time. */
  inkMuted: "#525250",
  /** Hairline dividers between property rows. */
  divider: "#E5E5E2",
  /** Chip on the numbered marker — gold on dark for contrast on light bg. */
  chipInk: "#18181B",
} as const;

// ---------------------------------------------------------------------------
// Date / time formatting (Eastern time — project is NJ-based)
// ---------------------------------------------------------------------------

/**
 * Format one property's OH window as "Sat · 11:00 AM – 1:00 PM".
 *
 * Uses an EN DASH (U+2013) for the range separator — brand call: en dash
 * reads cleaner than a hyphen at large display sizes and matches typographic
 * standards for time ranges.
 *
 * - `start` null + `end` null → "Time TBA"
 * - `start` set + `end` null → just the start time
 * - both set                 → "Day · Start – End"
 * - parse failure            → "Time TBA" (defensive — don't take down the
 *   whole render because one ISO string is malformed upstream).
 */
function formatPropertyOH(
  start: string | null,
  end: string | null,
): string {
  if (!start) return "Time TBA";
  const startDate = new Date(start);
  if (Number.isNaN(startDate.getTime())) return "Time TBA";

  const weekday = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    timeZone: "America/New_York",
  }).format(startDate);

  const startTime = formatTimeOfDay(startDate);

  if (!end) {
    return `${weekday} · ${startTime}`;
  }
  const endDate = new Date(end);
  if (Number.isNaN(endDate.getTime())) {
    return `${weekday} · ${startTime}`;
  }
  const endTime = formatTimeOfDay(endDate);
  // why: en dash (U+2013), not hyphen. Brand typography rule for ranges.
  return `${weekday} · ${startTime} – ${endTime}`;
}

/**
 * Format a Date as "11:00 AM" / "1:30 PM" in America/New_York. Always
 * renders minutes (zero-padded) so the time-range visually balances —
 * "11:00 AM – 1:00 PM" looks more deliberate than "11 AM – 1 PM" at the
 * font sizes this template uses.
 */
function formatTimeOfDay(d: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "America/New_York",
  }).format(d);
}

/** Format USD price for the per-row price chip. Returns null when unset. */
function formatPriceChip(price: number | null): string | null {
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
    return null;
  }
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(price);
}

/**
 * Compose the "city, state ZIP" line — same pattern V1 primitives use, but
 * extracted here because the event hero renders this for every row.
 */
function composeCityStateZip(p: MultiOHEventProperty): string {
  return [
    [p.city, p.state].filter(Boolean).join(", "),
    p.zip ?? "",
  ]
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .join(" ")
    .trim();
}

// ---------------------------------------------------------------------------
// Density model — row heights + font scales adapt to property count
// ---------------------------------------------------------------------------
//
// The property list is the most important content. Hard rule: addresses
// must always be legible. Hierarchy of trim-downs as the list grows:
//   1. Tighten row height + reduce vertical padding.
//   2. Drop the "Hosted by {name}" sub-line at 8+.
//   3. Shrink the numbered chip + reduce its inset.
//
// Adjusted per format because story 9:16 has more vertical room than square,
// and portrait sits between. Returns concrete pixel values + a global font
// scale that the emitter multiplies into each text-style block.

interface RowDensity {
  /** Total height per property row in px. */
  rowHeight: number;
  /** Vertical padding inside the row, px. */
  rowPadY: number;
  /** Address font-size in px (Inter 700). */
  addressSize: number;
  /** Sub-line (city-state-time) font-size in px. */
  subSize: number;
  /** Numbered chip diameter in px. */
  chipSize: number;
  /** Chip font-size in px. */
  chipFontSize: number;
  /** Price chip font-size in px. */
  priceSize: number;
  /** Whether to draw the per-row "Hosted by …" sub-line if available. */
  showHostedBy: boolean;
  /** Whether to draw the divider rule between rows. */
  showDivider: boolean;
}

/**
 * Pick density values for a given (propertyCount, format) tuple.
 *
 * Tiers chosen by feel after laying out the three counts at the visual spec:
 *   • 2-3 properties → "spacious"  — addresses ~36-46px, ~140-150px per row
 *   • 4-6 properties → "balanced"  — addresses ~30-36px, ~90-110px per row
 *   • 7-9 properties → "compact"   — addresses ~24-28px, ~60-72px per row
 *
 * Each format applies its own multiplier on top of the base tier — story
 * 9:16 has the most vertical real estate, so its rows can be slightly
 * taller; square is the tightest constraint.
 */
export function computeRowDensity(
  propertyCount: number,
  format: PostFormat,
): RowDensity {
  // why: clamp to MULTI_OH_MIN/MAX bounds; outside-of-range counts shouldn't
  // crash the renderer, even though the wizard should already validate.
  const n = Math.max(2, Math.min(9, propertyCount));

  // Format multipliers — story has the most room, square the least.
  const heightMul =
    format === "story_9x16" ? 1.18 : format === "square_1x1" ? 1.08 : 1.0;
  const fontMul =
    format === "story_9x16" ? 1.08 : format === "square_1x1" ? 1.04 : 1.0;

  if (n <= 3) {
    return {
      rowHeight: Math.round(150 * heightMul),
      rowPadY: 24,
      addressSize: Math.round(44 * fontMul),
      subSize: Math.round(22 * fontMul),
      chipSize: 56,
      chipFontSize: 26,
      priceSize: Math.round(30 * fontMul),
      showHostedBy: true,
      showDivider: true,
    };
  }
  if (n <= 6) {
    return {
      rowHeight: Math.round(108 * heightMul),
      rowPadY: 18,
      addressSize: Math.round(34 * fontMul),
      subSize: Math.round(18 * fontMul),
      chipSize: 46,
      chipFontSize: 22,
      priceSize: Math.round(24 * fontMul),
      showHostedBy: n <= 5,
      showDivider: true,
    };
  }
  // 7-9 — compact
  return {
    rowHeight: Math.round(78 * heightMul),
    rowPadY: 12,
    addressSize: Math.round(26 * fontMul),
    subSize: Math.round(15 * fontMul),
    chipSize: 36,
    chipFontSize: 18,
    priceSize: Math.round(20 * fontMul),
    // why: at 7+ properties even portrait gets crowded; drop the
    // hosted-by sub-line so addresses stay dominant.
    showHostedBy: false,
    showDivider: true,
  };
}

// ---------------------------------------------------------------------------
// Shared head + base CSS
// ---------------------------------------------------------------------------

/**
 * <head> shared by all three formats. Preloads Inter (body) + Playfair
 * Display (headline serif) from Google Fonts.
 *
 * 2026-09-04 — switched `display=block` → `display=swap`. The screenshot
 * pipeline (chromium.ts HTML mode) now force-loads + verifies every
 * declared family before snapping, so the real fonts are there in the
 * normal case. `swap` is the backstop: if a font ever fails to arrive the
 * worst case is fallback-font text, not the empty hero card that `block`
 * produced when the snap landed inside the font block period.
 */
function eventOverviewHead(title: string): string {
  return `<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Playfair+Display:wght@600;700;800&display=swap" rel="stylesheet" />
</head>`;
}

/**
 * Base CSS shared across all three formats. Per-format styles override the
 * dimensions + headline sizes; the layout primitives (rows, chips, footer
 * rule) reuse the same class names so the visual language stays consistent.
 *
 * Parameterized on density + dimensions so the emitter can hand the same
 * CSS structure different concrete sizes per format.
 */
function baseCss(args: {
  width: number;
  height: number;
  margin: number;
  density: RowDensity;
}): string {
  const { width, height, margin, density } = args;
  return `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body {
    width: ${width}px; height: ${height}px;
    overflow: hidden; background: ${BRAND.surface};
  }
  body {
    font-family: "Inter", -apple-system, BlinkMacSystemFont, sans-serif;
    color: ${BRAND.ink};
    -webkit-font-smoothing: antialiased;
    text-rendering: geometricPrecision;
  }
  .frame {
    position: relative;
    width: ${width}px; height: ${height}px;
    padding: ${margin}px;
    display: flex; flex-direction: column;
  }
  /* ─── Header ──────────────────────────────────────────────────── */
  .header {
    display: flex; flex-direction: column; gap: 18px;
    margin-bottom: 32px;
  }
  .eyebrow {
    display: flex; align-items: center; gap: 18px;
  }
  .eyebrow-rule {
    width: 56px; height: 3px;
    background: linear-gradient(90deg, ${BRAND.gold} 0%, ${BRAND.goldDark} 100%);
    border-radius: 2px;
  }
  .eyebrow-text {
    font-family: "Inter", sans-serif;
    font-size: 20px; font-weight: 700; letter-spacing: 0.32em;
    color: ${BRAND.goldDark}; text-transform: uppercase;
  }
  .event-title {
    font-family: "Playfair Display", Georgia, serif;
    font-weight: 700; line-height: 1.05; letter-spacing: -0.015em;
    color: ${BRAND.ink};
    /* Per-format override sets font-size. */
  }
  /* ─── Property list ───────────────────────────────────────────── */
  .properties {
    flex: 1 1 auto; display: flex; flex-direction: column;
    min-height: 0;
  }
  .row {
    position: relative;
    display: flex; align-items: center; gap: 22px;
    height: ${density.rowHeight}px;
    padding: ${density.rowPadY}px 0;
    ${density.showDivider ? `border-bottom: 1px solid ${BRAND.divider};` : ""}
  }
  .row:first-child { border-top: 1px solid ${BRAND.divider}; }
  .row-num {
    flex-shrink: 0;
    width: ${density.chipSize}px; height: ${density.chipSize}px;
    border-radius: 50%;
    background: linear-gradient(135deg, ${BRAND.gold} 0%, ${BRAND.goldDark} 100%);
    color: ${BRAND.chipInk};
    display: flex; align-items: center; justify-content: center;
    font-family: "Inter", sans-serif;
    font-size: ${density.chipFontSize}px; font-weight: 800;
    letter-spacing: -0.02em;
    box-shadow: 0 2px 6px rgba(166,138,74,0.25);
  }
  .row-body {
    flex: 1 1 auto; min-width: 0;
    display: flex; flex-direction: column; gap: 4px;
  }
  .row-address {
    font-family: "Inter", sans-serif;
    font-size: ${density.addressSize}px; font-weight: 700;
    line-height: 1.1; letter-spacing: -0.012em;
    color: ${BRAND.ink};
    /* why: prevent extreme-long addresses from blowing out the row width. */
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .row-sub {
    display: flex; align-items: baseline; gap: 14px; flex-wrap: wrap;
    font-family: "Inter", sans-serif;
    font-size: ${density.subSize}px; font-weight: 500;
    color: ${BRAND.inkMuted};
  }
  .row-citystate {
    text-transform: uppercase; letter-spacing: 0.12em;
  }
  .row-dot {
    display: inline-block; width: 4px; height: 4px; border-radius: 50%;
    background: ${BRAND.gold}; vertical-align: middle;
  }
  .row-time {
    font-weight: 600; color: ${BRAND.ink};
  }
  .row-host {
    font-size: ${Math.max(13, Math.round(density.subSize * 0.85))}px;
    color: ${BRAND.inkMuted};
    font-style: italic; letter-spacing: 0.02em;
  }
  .row-right {
    flex-shrink: 0; display: flex; flex-direction: column;
    align-items: flex-end; gap: 6px;
  }
  .row-price {
    display: inline-block;
    padding: 6px 14px;
    background: ${BRAND.ink}; color: ${BRAND.gold};
    border-radius: 4px;
    font-family: "Inter", sans-serif;
    font-size: ${density.priceSize}px; font-weight: 800;
    letter-spacing: -0.01em;
  }
  /* 2026-08-19 — price_reduction roundup: struck-through previous price
     under the (new-price) chip. Sized off the sub-line so it never
     competes with the chip itself. */
  .row-was {
    font-family: "Inter", sans-serif;
    font-size: ${Math.max(12, Math.round(density.subSize * 0.9))}px;
    font-weight: 600;
    color: ${BRAND.inkMuted};
    text-decoration: line-through;
    text-decoration-thickness: 1.5px;
  }
  /* ─── Footer (brand strip) ───────────────────────────────────── */
  /* The agent-name/phone block was removed 2026-05-21 — per-property
     hosting attribution lives on each carousel slide. Only the brand
     strip remains here as the hero's bottom anchor. */
  .agent-block {
    margin-top: 32px;
    padding-top: 28px;
    border-top: 2px solid ${BRAND.ink};
    /* why: thick rule above the brand strip tells the eye "this is the close". */
    position: relative;
  }
  .agent-block::before {
    content: "";
    position: absolute; top: -2px; left: 0;
    width: 96px; height: 2px;
    background: linear-gradient(90deg, ${BRAND.gold} 0%, ${BRAND.goldDark} 100%);
  }
  /* ─── Brand mark ─────────────────────────────────────────────── */
  .brand-rule {
    width: 100%; height: 1px;
    background: linear-gradient(90deg, ${BRAND.gold} 0%, transparent 100%);
  }
  .brand-row {
    margin-top: 14px;
    display: flex; justify-content: space-between; align-items: center;
  }
  .brand {
    display: flex; align-items: center; gap: 12px;
  }
  .brand-mark {
    width: 36px; height: 36px; border-radius: 7px;
    background: linear-gradient(135deg, ${BRAND.gold} 0%, ${BRAND.goldDark} 100%);
    display: flex; align-items: center; justify-content: center;
    font-family: "Inter", sans-serif;
    font-size: 16px; font-weight: 800;
    color: ${BRAND.ink}; letter-spacing: -0.02em;
  }
  .brand-text {
    font-family: "Inter", sans-serif;
    font-size: 14px; font-weight: 700; letter-spacing: 0.2em;
    color: ${BRAND.ink}; text-transform: uppercase;
  }
  .brand-tag {
    font-family: "Inter", sans-serif;
    font-size: 12px; font-weight: 600; letter-spacing: 0.18em;
    color: ${BRAND.inkMuted}; text-transform: uppercase;
  }
  `;
}

// ---------------------------------------------------------------------------
// Shared building blocks (called by each emitter)
// ---------------------------------------------------------------------------

/**
 * Render one property row's HTML. Reused by all three format emitters because
 * the row layout is identical across formats — only the surrounding margins
 * and density vary.
 *
 * Every user-controlled string is escaped at the leaf. `index` is 1-based
 * for the visible chip number.
 */
function renderPropertyRow(
  p: MultiOHEventProperty,
  index: number,
  density: RowDensity,
  kind: RoundupType,
): string {
  const baseAddress = (p.address ?? "").trim();
  // 2026-05-22 — suffix the unit identifier onto the displayed address so
  // condo / townhouse / lot consumers know which unit to visit. Skipped
  // for single-family homes (unit_number stays null after the sanitizer).
  const unit = (p.unit_number ?? "").trim();
  const address = unit
    ? baseAddress
      ? `${baseAddress} · ${unit}`
      : unit
    : baseAddress;
  const cityStateZip = composeCityStateZip(p);

  // ---- sub-line + right column, per kind --------------------------------
  // OH: "city-state · Sat 11–1 PM [· Sun 10–12]" + list-price chip +
  //     optional Hosted-by italic line.
  // UC: "city-state · Under contract Aug 15" + list-price chip.
  // PR: "city-state" + NEW-price chip with the struck-through old price
  //     beneath it. No hosted-by anywhere outside OH.
  const subParts: string[] = [];
  if (cityStateZip) {
    subParts.push(
      `<span class="row-citystate">${escapeHtml(cityStateZip)}</span>`,
    );
  }

  let priceChip: string | null;
  let wasLine: string | null = null;
  let hostedBy: string | null = null;

  if (kind === "open_house") {
    // 2026-05-22 — when the user picks multiple OHs for the same property
    // (e.g. Sat + Sun for one condo unit), `oh_sessions` holds the full
    // list. Format each as "Sat · 11–1 PM" and join with a separator so
    // the row's sub-line reads "Villas, NJ · Sat 11–1 PM · Sun 10–12 PM".
    const sessions =
      p.oh_sessions && p.oh_sessions.length > 0
        ? p.oh_sessions
        : [{ start_at: p.oh_start_at, end_at: p.oh_end_at }];
    const sessionLabels = sessions
      .map((s) => formatPropertyOH(s.start_at, s.end_at))
      .filter((s): s is string => typeof s === "string" && s.length > 0);
    for (const label of sessionLabels) {
      if (subParts.length > 0) {
        subParts.push(`<span class="row-dot"></span>`);
      }
      subParts.push(`<span class="row-time">${escapeHtml(label)}</span>`);
    }
    priceChip = formatPriceChip(p.list_price);
    hostedBy =
      density.showHostedBy &&
      typeof p.hosting_agent_name === "string" &&
      p.hosting_agent_name.trim().length > 0
        ? p.hosting_agent_name.trim()
        : null;
  } else if (kind === "under_contract") {
    const dateLabel = formatEventDateShort(p.event_date ?? null);
    if (dateLabel) {
      if (subParts.length > 0) {
        subParts.push(`<span class="row-dot"></span>`);
      }
      subParts.push(
        `<span class="row-time">${escapeHtml(`Under contract ${dateLabel}`)}</span>`,
      );
    }
    priceChip = formatPriceChip(p.list_price);
  } else if (kind === "just_listed") {
    // 2026-10-09 — "city-state" + list-price chip.
    priceChip = formatPriceChip(p.list_price);
  } else if (kind === "just_sold") {
    // 2026-10-09 (John) — the SOLD price is the chip, not the close date.
    // The wizard carries close_price in price_new; no list-price fallback
    // so an unrecorded sale price never shows the asking price as "sold".
    priceChip = formatPriceChip(p.price_new ?? null);
  } else {
    // price_reduction — the NEW price is the chip; the old price sits
    // struck-through beneath it. Fall back to list_price when the wizard
    // didn't carry price_new (defensive; it always should).
    priceChip = formatPriceChip(p.price_new ?? p.list_price);
    const oldChip = formatPriceChip(p.price_old ?? null);
    if (oldChip) wasLine = `was ${oldChip}`;
  }

  const rightParts: string[] = [];
  if (priceChip) {
    rightParts.push(`<div class="row-price">${escapeHtml(priceChip)}</div>`);
  }
  if (wasLine) {
    rightParts.push(`<div class="row-was">${escapeHtml(wasLine)}</div>`);
  }

  return `<div class="row">
    <div class="row-num">${index}</div>
    <div class="row-body">
      ${address ? `<div class="row-address">${escapeHtml(address)}</div>` : ""}
      ${subParts.length > 0 ? `<div class="row-sub">${subParts.join("")}</div>` : ""}
      ${hostedBy ? `<div class="row-host">Hosted by ${escapeHtml(hostedBy)}</div>` : ""}
    </div>
    ${rightParts.length > 0 ? `<div class="row-right">${rightParts.join("")}</div>` : ""}
  </div>`;
}

/**
 * 2026-08-22 (John) — the roundup kinds lost their slide cap (FB-only
 * posts), but the hero card physically fits at most 9 property rows. This
 * helper is what every hero emitter now calls instead of mapping
 * `input.properties` directly: it renders the first {@link HERO_MAX_ROWS}
 * rows and, when more exist, one trailing "+ N more this week" row in the
 * same visual language. The CAROUSEL is unaffected — every property still
 * gets its own slide; only the hero's list is elided.
 *
 * Pair with `heroRowCount()` when computing density / headline tiers so
 * the type scale is chosen for the rows actually drawn.
 */
export const HERO_MAX_ROWS = 9;

export function heroRowCount(propertyCount: number): number {
  return Math.min(propertyCount, HERO_MAX_ROWS);
}

function renderHeroRows(
  properties: readonly MultiOHEventProperty[],
  density: RowDensity,
  kind: RoundupType,
): string {
  const shown = properties.slice(0, HERO_MAX_ROWS);
  const overflow = properties.length - shown.length;
  const rows = shown
    .map((p, i) => renderPropertyRow(p, i + 1, density, kind))
    .join("");
  if (overflow <= 0) return rows;
  // Overflow row reuses the standard row classes so density styling and
  // the compact-tier overrides apply to it automatically.
  return (
    rows +
    `<div class="row">
    <div class="row-num">+</div>
    <div class="row-body">
      <div class="row-address">+ ${overflow} more this week</div>
      <div class="row-sub"><span class="row-citystate">All ${properties.length} are in this post</span></div>
    </div>
  </div>`
  );
}

/** "Aug 15" style short date for the UC sub-line. Null-safe. */
function formatEventDateShort(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "America/New_York",
  });
}

/**
 * Render the hero card's footer block.
 *
 * 2026-05-21 — the previous version of this function rendered an event-level
 * agent name + Call/Email pairs at the bottom of the hero. We removed those
 * because each per-property slide already carries its own
 * `hosting_agent_name`, and a single big "Agent" attribution on the hero
 * contradicted multi-host events (a Larissa event with PJ hosting one home
 * was misleadingly stamped "Larissa Johnson" big at the bottom).
 *
 * What's left is the brand strip — gold rule + Century 21 mark + "Open
 * House Event" tag — which still anchors the bottom of the hero card
 * visually without claiming a single agent.
 *
 * `input` is kept in the signature for future use (e.g., a future per-event
 * co-marketed office stamp could read input.office_name). For now, the
 * footer is identical across every event.
 */
function renderAgentBlock(input: MultiOHEventInput): string {
  // 2026-08-19 — the footer tag follows the event kind ("Open House Event"
  // / "This Week at Alliance" for the roundups).
  const tag = KIND_COPY[eventKindOf(input)].brandTag;
  return `<div class="agent-block">
    <div class="brand-rule"></div>
    <div class="brand-row">
      <div class="brand">
        <div class="brand-mark">21</div>
        <div class="brand-text">Century 21 Alliance</div>
      </div>
      <div class="brand-tag">${escapeHtml(tag)}</div>
    </div>
  </div>`;
}

// ---------------------------------------------------------------------------
// Emitter — Square 1:1 · 1080×1080
// ---------------------------------------------------------------------------

/**
 * Square 1:1 — the default feed format as of 2026-05-24. Authored 2026-05-27
 * to replace the portrait fallback. Compared to the portrait emitter:
 *
 *  • Smaller headline tier (60 / 50 / 42 vs 72 / 60 / 52) — the 1080-tall
 *    frame can't carry a 72px serif headline plus 9 rows plus a brand strip
 *    without the rows getting starved. The tier curve is tuned so 2–3
 *    properties still feel hero-scale, 4–6 reads as a tidy list, and 7–9
 *    fits without ellipsis on typical addresses.
 *
 *  • Tighter header gap (18px) and margin-bottom (28px) — saves ~16px of
 *    vertical real estate that goes back to the property rows.
 *
 *  • Tighter footer (margin-top 24, padding-top 24) — the brand strip is
 *    the close, but in a 1:1 frame it can sit closer to the last row
 *    without looking crowded; the gold-rule above the strip carries the
 *    visual separation.
 *
 *  • Compact-tier row override — at 7–9 properties the shared
 *    computeRowDensity heightMul of 1.08 leaves the rows too tall to fit
 *    nine of them between header and footer. This emitter overrides
 *    .row { height } at the compact tier so the column still closes
 *    inside the frame. Spacious + balanced tiers use the shared values
 *    unmodified — they already fit comfortably.
 *
 * Brand language matches the portrait emitter exactly: Playfair Display for
 * the headline, Inter for body, Alliance gold + Obsessed Grey, off-white
 * surface. Same per-row content (address, OH session(s), price, hosted-by).
 * Same footer (brand strip + "Open House Event" tag; no per-event agent
 * attribution since the 2026-05-21 cleanup).
 */
export function emitEventOverviewSquare(input: MultiOHEventInput): string {
  const fmt: PostFormat = "square_1x1";
  const { width, height } = PLATFORM_DIMENSIONS[fmt];
  const margin = 56;
  // 2026-08-22 — density + headline tiers key off the rows actually DRAWN
  // (capped at HERO_MAX_ROWS); uncapped roundups elide the rest into a
  // "+N more" row. See renderHeroRows.
  const n = heroRowCount(input.properties.length);
  const density = computeRowDensity(n, fmt);
  // Headline tier curve re-balanced for the shorter frame.
  const titleSize = n <= 3 ? 60 : n <= 6 ? 50 : 42;

  // Compact-tier row override. At 7–9 properties the shared density's row
  // heights would exceed the available column height in a 1:1 frame, so
  // squeeze height + vertical padding here. Spacious/balanced tiers fit
  // without intervention.
  //
  // Numbers picked to land 9 rows + header + footer + margins under 1080:
  //   header ~140 + footer ~96 + margins 112 + 9×64 = 924 → ~156px slack.
  const compactRowOverride =
    n >= 7
      ? `
.row { height: 64px; padding: 10px 0; gap: 18px; }
.row-address { font-size: ${Math.min(density.addressSize, 24)}px; }
.row-sub { font-size: ${Math.min(density.subSize, 14)}px; gap: 10px; }
.row-num {
  width: ${Math.min(density.chipSize, 34)}px;
  height: ${Math.min(density.chipSize, 34)}px;
  font-size: ${Math.min(density.chipFontSize, 17)}px;
}
.row-price {
  font-size: ${Math.min(density.priceSize, 18)}px;
  padding: 5px 11px;
}`
      : "";

  const kind = eventKindOf(input);
  const copy = KIND_COPY[kind];
  const rowsHtml = renderHeroRows(input.properties, density, kind);
  const title = deriveTitleForKind(kind, input.properties);

  return `<!doctype html>
<html lang="en">
${eventOverviewHead(`${copy.eyebrow} — ${title}`)}
<style>
${baseCss({ width, height, margin, density })}
.header { gap: 18px; margin-bottom: 28px; }
.event-title { font-size: ${titleSize}px; }
.agent-block { margin-top: 24px; padding-top: 24px; }
${compactRowOverride}
</style>
<body>
  <div class="frame">
    <div class="header">
      <div class="eyebrow">
        <span class="eyebrow-rule"></span>
        <span class="eyebrow-text">${escapeHtml(copy.eyebrow)}</span>
      </div>
      <div class="event-title">${escapeHtml(title)}</div>
    </div>
    <div class="properties">${rowsHtml}</div>
    ${renderAgentBlock(input)}
  </div>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Emitter — Portrait 4:5 · 1080×1350
// ---------------------------------------------------------------------------

/**
 * Portrait 4:5 — IG's preferred feed format. Extra 270px of vertical room
 * over square; everything gets more breathing space. Margins bumped to 60px,
 * headline up to 72px to take advantage of the taller frame.
 *
 * 2026-05-27 — retained as an exported helper, but no longer wired into
 * `pickEmitter`. Square 1:1 is the active feed format; the dedicated
 * emitEventOverviewSquare above replaces the prior fallback through this
 * function. Kept in place in case a future portrait_4x5 format is restored.
 */
export function emitEventOverviewPortrait(input: MultiOHEventInput): string {
  const fmt: PostFormat = "square_1x1";
  const { width, height } = PLATFORM_DIMENSIONS[fmt];
  const margin = 60;
  // 2026-08-22 — density + headline tier from the rows actually drawn
  // (capped at HERO_MAX_ROWS); see renderHeroRows.
  const nRows = heroRowCount(input.properties.length);
  const density = computeRowDensity(nRows, fmt);

  const titleSize = nRows <= 3 ? 72 : nRows <= 6 ? 60 : 52;

  const kind = eventKindOf(input);
  const copy = KIND_COPY[kind];
  const rowsHtml = renderHeroRows(input.properties, density, kind);
  const title = deriveTitleForKind(kind, input.properties);

  return `<!doctype html>
<html lang="en">
${eventOverviewHead(`${copy.eyebrow} — ${title}`)}
<style>
${baseCss({ width, height, margin, density })}
.header { gap: 22px; margin-bottom: 40px; }
.event-title { font-size: ${titleSize}px; }
.agent-block { margin-top: 40px; padding-top: 32px; }
</style>
<body>
  <div class="frame">
    <div class="header">
      <div class="eyebrow">
        <span class="eyebrow-rule"></span>
        <span class="eyebrow-text">${escapeHtml(copy.eyebrow)}</span>
      </div>
      <div class="event-title">${escapeHtml(title)}</div>
    </div>
    <div class="properties">${rowsHtml}</div>
    ${renderAgentBlock(input)}
  </div>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Emitter — Story 9:16 · 1080×1920
// ---------------------------------------------------------------------------

/**
 * Story 9:16 — IG/FB Story format. Respects platform safe zones: 0-250px at
 * the top is reserved for status bar + profile avatar; 1720-1920px at the
 * bottom is reserved for the Send box + swipe-up UI. We render an outer
 * frame at full 1080×1920 (CSS lays out top-to-bottom) but pad the .frame
 * element so critical content sits between 250-1720.
 *
 * Implementation: top padding = 250 + 60 outer margin; bottom padding =
 * 200 (puts the brand row right at ~1720). This means the visible content
 * band is ~310 → ~1720 = 1410px of vertical room — plenty for 9 rows even
 * at the compact density.
 */
export function emitEventOverviewStory(input: MultiOHEventInput): string {
  const fmt: PostFormat = "story_9x16";
  const { width, height } = PLATFORM_DIMENSIONS[fmt];
  const margin = 64;
  // 2026-08-22 — density + headline tier from the rows actually drawn
  // (capped at HERO_MAX_ROWS); see renderHeroRows.
  const nRows = heroRowCount(input.properties.length);
  const density = computeRowDensity(nRows, fmt);

  const titleSize = nRows <= 3 ? 76 : nRows <= 6 ? 64 : 56;

  const kind = eventKindOf(input);
  const copy = KIND_COPY[kind];
  const rowsHtml = renderHeroRows(input.properties, density, kind);

  // why: story format pads top/bottom heavily to clear IG's UI overlays.
  // The 310px top padding = 250 safe zone + 60 visual breathing room.
  // The 200px bottom padding tucks the brand footer above the 1720 line.
  const title = deriveTitleForKind(kind, input.properties);

  return `<!doctype html>
<html lang="en">
${eventOverviewHead(`${copy.eyebrow} — ${title}`)}
<style>
${baseCss({ width, height, margin, density })}
.frame {
  padding: 310px ${margin}px 200px ${margin}px;
}
.header { gap: 24px; margin-bottom: 44px; }
.event-title { font-size: ${titleSize}px; }
.agent-block { margin-top: 44px; padding-top: 32px; }
</style>
<body>
  <div class="frame">
    <div class="header">
      <div class="eyebrow">
        <span class="eyebrow-rule"></span>
        <span class="eyebrow-text">${escapeHtml(copy.eyebrow)}</span>
      </div>
      <div class="event-title">${escapeHtml(title)}</div>
    </div>
    <div class="properties">${rowsHtml}</div>
    ${renderAgentBlock(input)}
  </div>
</body>
</html>`;
}
