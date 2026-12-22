import "server-only";

/**
 * Shared per-post metric formulas — single source of truth for "views" and
 * "engagements" across the dashboard, the Owner Story, and the weekly social
 * media email.
 *
 * History: we drifted twice in a row (weekly email on 2026-05-19, Owner
 * Story on 2026-05-20) because each surface re-implemented these calculations
 * inline. This file exists so future surfaces can `import { reachOf,
 * engagementsOf }` instead of copying the formula.
 *
 * If you change anything here, every report that displays per-post or
 * aggregate-post numbers will update at the same time. Don't fork.
 */

export type MetricsBag = Record<string, unknown> | null | undefined;

export interface PostMetricsRow {
  metrics: MetricsBag;
  media_type: string | null;
  platform: string;
}

export function readNum(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.length > 0) {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

/**
 * Per-post VIEWS: the one headline number every surface shows (2026-12-22,
 * John). Returns the highest count the platform reports for the post.
 *
 *   plays        total video plays incl. replays (FB video, TikTok)
 *   impressions  total views (IG `views`, FB photo `post_media_view`)
 *   reach        unique viewers, always <= views, so it only wins when the
 *                platform never gave us a view count
 *
 * LABEL IT "VIEWS", NEVER "REACH" OR "PEOPLE". The number includes repeat
 * views, so "people reached" is a false claim, and it goes to sellers.
 *
 * Fields and variables downstream are still named `reach` (types, stored
 * report KPIs, DB columns). Only the meaning and the labels changed.
 */
export function viewsOf(metrics: MetricsBag): number {
  const m = metrics ?? {};
  return Math.max(
    readNum(m.plays),
    readNum(m.impressions),
    readNum(m.views),
    readNum(m.reach),
  );
}

/** Row-shaped alias of viewsOf, kept for existing callers. */
export function reachOf(row: PostMetricsRow): number {
  return viewsOf(row.metrics);
}

/**
 * Per-post engagements mirroring Meta Business Suite's "Engagement" tally:
 * reactions + comments + shares + saves + link clicks.
 *
 * The link_clicks field is the bulk of FB Reel engagement (verified against
 * the 110 W Garfield Reel 2026-05-17 — Meta UI showed 267 engagement
 * (28 + 3 + 17 + 219); our pre-fix tally was 48 because we weren't summing
 * link_clicks). On IG / TT this field is typically 0 or undefined so it has
 * no effect.
 */
/**
 * Whether the platform actually REPORTS a reach-type number for this post.
 *
 * Context (verified live against the Graph API 2026-07-17): Meta removed
 * post-level reach/impressions/engaged_users for STATIC Facebook posts
 * (photos + carousels) — the API returns "(#100) must be a valid insights
 * metric", not zero. Only video/Reel FB posts still have reach (via the
 * video-views node, fb-sync v17). So a static FB post whose metrics bag has
 * no reach-type key isn't a zero-reach post — it's an unreported one.
 *
 * Surfaces should render these as "Not reported by FB" instead of "0" so
 * sellers/agents don't read a Meta limitation as a failed post. A few
 * pre-deprecation static posts still carry stale reach values; those keys
 * exist, so they keep displaying their number.
 */
export function isReachReported(row: PostMetricsRow): boolean {
  const isVideo = row.media_type === "video" || row.media_type === "reel";
  if (row.platform !== "facebook" || isVideo) return true;
  const m = row.metrics ?? {};
  return "reach" in m || "impressions" in m || "plays" in m;
}

export function engagementsOf(row: { metrics: MetricsBag }): number {
  const m = row.metrics ?? {};
  return (
    readNum(m.likes) +
    readNum(m.comments) +
    readNum(m.shares) +
    readNum(m.saves) +
    readNum(m.link_clicks)
  );
}
