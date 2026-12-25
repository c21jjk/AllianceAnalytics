import { viewsOf } from "@/lib/data/post-metrics";
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

/**
 * Property data source for the analytics-side `/properties` index.
 *
 * Reads `public.properties` (the AllianceAnalytics-side mirror, replicated
 * from the Listings DB on save) plus rolls up post counts + reach + engagement
 * per property in a single bulk query.
 *
 * Sorting and office filtering happen at the database for correctness;
 * post rollups are computed in-memory afterwards (one bulk query, ~21 rows
 * today, fine to scale to a few thousand).
 *
 * The /properties detail page (`/properties/[mls]`) is still on fixtures —
 * out of scope for this fetcher. When that page moves to live data, this
 * module can grow a per-mls fetcher.
 */

export type PropertySortKey =
  | "newest"
  | "oldest"
  | "price_desc"
  | "price_asc"
  | "office_asc"
  | "dom_desc";

export interface PropertySummary {
  id: string;
  mls_number: string;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  list_price: number | null;
  listing_date: string | null;
  agent_name: string | null;
  /** Listing agent email — drives the agent-notification + mailto flows. */
  agent_email: string | null;
  /** Listing agent phone — Phase 5 column, consumed by SMS in Phase 6. */
  agent_phone: string | null;
  hero_image_url: string | null;
  /** Bright "Coming Soon" — status is active, UI shows a banner. */
  is_coming_soon: boolean;
  status: "active" | "pending" | "sold" | "expired";
  source_mls: string | null;
  /** Raw Paragon LO1_OrganizationName (e.g. "CENTURY 21 ALLIANCE wc"). UI normalizes. */
  listing_office_name: string | null;
  dom_days: number | null;
  property_type: string | null;
  bedrooms: number | null;
  bathrooms_full: number | null;
  bathrooms_half: number | null;
  public_remarks: string | null;
  /** Total posts linked to this property. */
  post_count: number;
  /** Sum of reach across all linked posts. */
  total_reach: number;
  /** Sum of likes + comments + shares + saves across all linked posts. */
  total_engagements: number;
  updated_at: string;
}

interface DbPropertyRow {
  id: string;
  mls_number: string;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  list_price: number | null;
  listing_date: string | null;
  agent_name: string | null;
  agent_email: string | null;
  agent_phone: string | null;
  hero_image_url: string | null;
  is_coming_soon: boolean | null;
  status: "active" | "pending" | "sold" | "expired";
  source_mls: string | null;
  listing_office_name: string | null;
  dom_days: number | null;
  property_type: string | null;
  bedrooms: number | null;
  bathrooms_full: number | null;
  bathrooms_half: number | null;
  public_remarks: string | null;
  updated_at: string;
}

interface DbPostMetricsRow {
  property_id: string | null;
  metrics: Record<string, unknown> | null;
}

function readNum(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.length > 0) {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

export type ListingStatusTab = "active" | "pending" | "sold" | "expired" | "all";

/** Listings per page on /properties. */
export const LISTINGS_PAGE_SIZE = 25;

export interface FetchListingsPageOptions {
  status: ListingStatusTab;
  sort?: PropertySortKey;
  /** Office display name from the `offices` table, e.g. "LBI". */
  office?: string | null;
  /** Free text over MLS #, address, city, zip and agent. */
  q?: string | null;
  /** 1-based. Clamped to the last page. */
  page?: number;
}

export interface ListingsPage {
  rows: Array<PropertySummary & { office_label: string; buyer_side: boolean }>;
  page: number;
  page_count: number;
  total: number;
  /** Matches per status with the current office + search applied. */
  counts: Record<ListingStatusTab, number>;
}

type LightRow = Omit<DbPropertyRow, "public_remarks"> & {
  office_id: string | null;
  alliance_role: string | null;
  buyer_agent_name: string | null;
};

/**
 * One page of the Listings index.
 *
 * Reads a light row for every listing (no remarks) so the status counts,
 * office filter and search cover the whole inventory, then loads the heavy
 * parts (remarks, post rollups) for the visible page only.
 */
export async function fetchListingsPage(
  opts: FetchListingsPageOptions,
): Promise<ListingsPage> {
  const supabase = createAdminClient();

  const [{ data: all }, { data: officeRows }] = await Promise.all([
    fetchAllRows<LightRow>("listings/index", (from, to) =>
      supabase
        .from("properties")
        .select(
          "id, mls_number, address, city, state, zip, list_price, listing_date, agent_name, agent_email, agent_phone, buyer_agent_name, hero_image_url, is_coming_soon, status, source_mls, listing_office_name, office_id, alliance_role, dom_days, property_type, bedrooms, bathrooms_full, bathrooms_half, updated_at",
        )
        .order("id", { ascending: true })
        .range(from, to),
    ),
    supabase.from("offices").select("id, name"),
  ]);
  const officeName = new Map(
    ((officeRows ?? []) as { id: string; name: string }[]).map((o) => [
      o.id,
      o.name,
    ]),
  );
  const labelOf = (p: LightRow): string =>
    (p.office_id ? officeName.get(p.office_id) : undefined) ??
    normalizeOfficeName(p.listing_office_name);

  const words = (opts.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const matching = all.filter((p) => {
    if (opts.office && labelOf(p) !== opts.office) return false;
    if (words.length === 0) return true;
    const hay = [
      p.mls_number,
      p.address,
      p.city,
      p.zip,
      p.agent_name,
      p.buyer_agent_name,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return words.every((w) => hay.includes(w));
  });

  const counts: ListingsPage["counts"] = {
    active: 0,
    pending: 0,
    sold: 0,
    expired: 0,
    all: matching.length,
  };
  for (const p of matching) counts[p.status] += 1;

  const filtered =
    opts.status === "all"
      ? matching
      : matching.filter((p) => p.status === opts.status);
  sortListings(filtered, opts.sort ?? "newest", labelOf);

  const page_count = Math.max(1, Math.ceil(filtered.length / LISTINGS_PAGE_SIZE));
  const page = Math.min(Math.max(1, opts.page ?? 1), page_count);
  const visible = filtered.slice(
    (page - 1) * LISTINGS_PAGE_SIZE,
    page * LISTINGS_PAGE_SIZE,
  );
  const ids = visible.map((p) => p.id);
  if (ids.length === 0) {
    return { rows: [], page, page_count, total: 0, counts };
  }

  const [{ data: remarkRows }, { data: postRows }] = await Promise.all([
    supabase.from("properties").select("id, public_remarks").in("id", ids),
    fetchAllRows<DbPostMetricsRow>("listings/post-rollup", (from, to) =>
      supabase
        .from("posts")
        .select("property_id, metrics")
        .in("property_id", ids)
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ]);
  const remarks = new Map(
    ((remarkRows ?? []) as { id: string; public_remarks: string | null }[]).map(
      (r) => [r.id, r.public_remarks],
    ),
  );
  const rollup = new Map<
    string,
    { post_count: number; total_reach: number; total_engagements: number }
  >();
  for (const r of postRows) {
    if (!r.property_id) continue;
    const m = r.metrics ?? {};
    const cur = rollup.get(r.property_id) ?? {
      post_count: 0,
      total_reach: 0,
      total_engagements: 0,
    };
    cur.post_count += 1;
    cur.total_reach += viewsOf(m);
    cur.total_engagements +=
      readNum(m.likes) + readNum(m.comments) + readNum(m.shares) + readNum(m.saves);
    rollup.set(r.property_id, cur);
  }

  return {
    page,
    page_count,
    total: filtered.length,
    counts,
    rows: visible.map((p) => ({
      ...p,
      is_coming_soon: p.is_coming_soon === true,
      public_remarks: remarks.get(p.id) ?? null,
      post_count: rollup.get(p.id)?.post_count ?? 0,
      total_reach: rollup.get(p.id)?.total_reach ?? 0,
      total_engagements: rollup.get(p.id)?.total_engagements ?? 0,
      office_label: labelOf(p),
      buyer_side: p.alliance_role === "buyer",
    })),
  };
}

/** In-place sort. Missing values always go last. */
function sortListings(
  rows: LightRow[],
  sort: PropertySortKey,
  labelOf: (p: LightRow) => string,
): void {
  const by = (
    get: (p: LightRow) => string | number | null,
    dir: 1 | -1,
  ) => (a: LightRow, b: LightRow): number => {
    const x = get(a);
    const y = get(b);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return x < y ? -dir : x > y ? dir : 0;
  };
  const newest = by((p) => p.listing_date ?? null, -1);
  const primary: Record<PropertySortKey, (a: LightRow, b: LightRow) => number> = {
    newest,
    oldest: by((p) => p.listing_date ?? null, 1),
    price_desc: by((p) => (p.list_price === null ? null : Number(p.list_price)), -1),
    price_asc: by((p) => (p.list_price === null ? null : Number(p.list_price)), 1),
    office_asc: by(labelOf, 1),
    dom_desc: by((p) => p.dom_days, -1),
  };
  rows.sort((a, b) => primary[sort](a, b) || newest(a, b));
}

/**
 * Normalize the raw Paragon `LO1_OrganizationName` into a clean display
 * label. The same Alliance office appears with different raw strings across
 * CMC and SJSR (e.g. "CENTURY 21 ALLIANCE wc" and "CENTURY 21 ALLIANCE-104A"
 * both refer to the Wildwood Crest office). This function strips the
 * "Century 21 Alliance" prefix, drops trailing Paragon-internal codes, and
 * expands known short codes into their full office names.
 */
/**
 * Maps Paragon office suffix codes to Alliance office display names.
 *
 * - CMC suffixes (wc, oc, ncm) come from the human-readable raw string.
 * - SJSR suffixes (S104B, S104L, O1O4J, …) are Paragon's internal IDs.
 *   We pin them by cross-checking listings that appear in BOTH feeds — when
 *   one CMC row says "NCM" and the SJSR row for the same property says
 *   "S104L", the SJSR code resolves to North Cape May.
 *
 * Any code not in the map falls through to a title-cased version of the
 * raw suffix (`AllianceUnknownLabel`). Better to surface "Alliance 104A"
 * than guess wrong — Egg Harbor Township is a listing LOCATION, not an
 * Alliance office.
 */
const OFFICE_CODE_MAP: Record<string, string> = {
  // CMC raw suffixes
  wc: "Wildwood Crest",
  oc: "Ocean City",
  ncm: "North Cape May",
  // SJSR Paragon codes — only entries verified by cross-feed match
  s104l: "North Cape May", // verified via 10 Empire Dr (CMC: NCM, SJSR: S104L)
  s104b: "Wildwood Crest",  // verified via 236 Roseann Ave (CMC: wc, SJSR: S104B)
  o1o4j: "Ocean City",      // verified via 430 S Shore Rd (CMC: oc, SJSR: O1O4J)
  s104i: "Ocean City",
  // Bright
  shipbottom: "LBI",
  cherryhilll: "Cherry Hill", // feed typo, three Ls
};

export function normalizeOfficeName(raw: string | null | undefined): string {
  if (!raw) return "Unknown office";
  // Strip "Century 21 Alliance" prefix in any casing/spacing.
  let cleaned = raw
    .replace(/century\s*21\s*alliance/i, "")
    .trim();
  // Strip leading separators (- — / : · spaces)
  cleaned = cleaned.replace(/^[-—\/:·\s]+/, "").trim();
  if (!cleaned) return "Alliance (HQ)";

  const lower = cleaned.toLowerCase().replace(/[\s_-]/g, "");
  if (OFFICE_CODE_MAP[lower]) return OFFICE_CODE_MAP[lower];

  // Drop a Paragon-style trailing code like "S104B" / "O1O4J" / "104A"
  // (kept here for fallback when not in the map).
  const stripped = cleaned.replace(/[-\s]?[A-Z]?\d+[A-Z]*$/i, "").trim();
  const candidate = stripped.length > 0 ? stripped : cleaned;

  // Title-case the leftover.
  return candidate.replace(/\w\S*/g, (txt) =>
    txt.charAt(0).toUpperCase() + txt.slice(1).toLowerCase()
  );
}

/**
 * Distinct normalized office labels for the filter chip strip. Sorted alpha.
 */
export async function listDistinctOfficeLabels(): Promise<string[]> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("properties")
    .select("listing_office_name")
    .eq("status", "active")
    .not("listing_office_name", "is", null);
  const set = new Set<string>();
  for (const r of (data ?? []) as { listing_office_name: string | null }[]) {
    if (r.listing_office_name) set.add(normalizeOfficeName(r.listing_office_name));
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

// ---------------------------------------------------------------------------
// Single-property fetch for the /properties/[mls] detail page.
// ---------------------------------------------------------------------------

export interface LinkedPost {
  id: string;
  platform: "facebook" | "instagram" | "tiktok";
  posted_at: string | null;
  caption: string | null;
  thumbnail_url: string | null;
  permalink: string | null;
  reach: number;
  total_engagements: number;
}

export interface PropertyDetail extends PropertySummary {
  /** Ordered newest-first. */
  posts: LinkedPost[];
}

/**
 * Fetch a single property by mls_number, including its linked posts. Returns
 * null when the property isn't in the live `properties` table. Used by the
 * detail page to fall back gracefully from the fixture-based legacy view.
 *
 * Case-insensitive match — the URL may carry the MLS in mixed case but the
 * DB stores the canonical form.
 */
export async function fetchPropertyByMls(
  mls: string,
): Promise<PropertyDetail | null> {
  const supabase = createAdminClient();
  const trimmed = mls.trim();
  if (!trimmed) return null;

  const { data: propRow, error } = await supabase
    .from("properties")
    .select(
      "id, mls_number, address, city, state, zip, list_price, listing_date, agent_name, agent_email, agent_phone, hero_image_url, is_coming_soon, status, source_mls, listing_office_name, dom_days, property_type, bedrooms, bathrooms_full, bathrooms_half, public_remarks, updated_at",
    )
    .ilike("mls_number", trimmed)
    .maybeSingle();
  if (error || !propRow) return null;

  const row = propRow as DbPropertyRow;

  // Pull posts via THREE routes so a stray cascade miss can't hide content:
  //   1. posts.property_id = row.id              (legacy anchor FK)
  //   2. post_listings.property_id = row.id      (join-table fan-out)
  //   3. post_groups.property_ids @> [row.id]    (group-level fallback)
  // Then de-dup by post id. Route 2 (added 2026-05-21) is what lets a
  // multi-property OH carousel surface on this listing's detail page even
  // when this listing isn't the carousel's anchor.
  const [postDirect, postListings, groupFallback] = await Promise.all([
    supabase
      .from("posts")
      .select("id, platform, posted_at, caption, thumbnail_url, permalink, metrics")
      .eq("property_id", row.id)
      .order("posted_at", { ascending: false }),
    supabase
      .from("post_listings")
      .select("post_id")
      .eq("property_id", row.id),
    supabase
      .from("post_groups")
      .select("id")
      .contains("property_ids", [row.id]),
  ]);

  const groupIds = (groupFallback.data ?? [])
    .map((g: { id: string }) => g.id)
    .filter(Boolean);

  type PostRow = {
    id: string;
    platform: "facebook" | "instagram" | "tiktok";
    posted_at: string | null;
    caption: string | null;
    thumbnail_url: string | null;
    permalink: string | null;
    metrics: Record<string, unknown> | null;
  };

  const directIds = new Set(
    (postDirect.data ?? []).map((p) => (p as { id: string }).id),
  );
  const joinIds = (postListings.data ?? [])
    .map((r: { post_id: string }) => r.post_id)
    .filter((id) => !directIds.has(id));

  let joinRows: PostRow[] = [];
  if (joinIds.length > 0) {
    const { data: joinPostRows } = await supabase
      .from("posts")
      .select(
        "id, platform, posted_at, caption, thumbnail_url, permalink, metrics",
      )
      .in("id", joinIds)
      .order("posted_at", { ascending: false });
    joinRows = (joinPostRows ?? []) as PostRow[];
  }

  let fallbackRows: PostRow[] = [];

  if (groupIds.length > 0) {
    const { data: groupPostRows } = await supabase
      .from("posts")
      .select(
        "id, platform, posted_at, caption, thumbnail_url, permalink, metrics",
      )
      .in("group_id", groupIds)
      .order("posted_at", { ascending: false });
    fallbackRows = (groupPostRows ?? []) as PostRow[];
  }

  // Merge + de-dup by post id, preserving newest-first order.
  const byId = new Map<string, PostRow>();
  for (const r of (postDirect.data ?? []) as PostRow[]) {
    byId.set(r.id, r);
  }
  for (const r of joinRows) {
    if (!byId.has(r.id)) byId.set(r.id, r);
  }
  for (const r of fallbackRows) {
    if (!byId.has(r.id)) byId.set(r.id, r);
  }
  const postRows = Array.from(byId.values()).sort((a, b) => {
    const ta = a.posted_at ? new Date(a.posted_at).getTime() : 0;
    const tb = b.posted_at ? new Date(b.posted_at).getTime() : 0;
    return tb - ta;
  });

  const posts: LinkedPost[] = ((postRows ?? []) as Array<{
    id: string;
    platform: "facebook" | "instagram" | "tiktok";
    posted_at: string | null;
    caption: string | null;
    thumbnail_url: string | null;
    permalink: string | null;
    metrics: Record<string, unknown> | null;
  }>).map((p) => {
    const m = (p.metrics ?? {}) as Record<string, unknown>;
    const reach = viewsOf(m);
    const eng =
      (Number(m.likes ?? 0) || 0) +
      (Number(m.comments ?? 0) || 0) +
      (Number(m.shares ?? 0) || 0) +
      (Number(m.saves ?? 0) || 0);
    return {
      id: p.id,
      platform: p.platform,
      posted_at: p.posted_at,
      caption: p.caption,
      thumbnail_url: p.thumbnail_url,
      permalink: p.permalink,
      reach,
      total_engagements: eng,
    };
  });

  const totalReach = posts.reduce((s, p) => s + p.reach, 0);
  const totalEngagements = posts.reduce((s, p) => s + p.total_engagements, 0);

  return {
    id: row.id,
    mls_number: row.mls_number,
    address: row.address,
    city: row.city,
    state: row.state,
    zip: row.zip,
    list_price:
      row.list_price === null ? null : Number(row.list_price),
    listing_date: row.listing_date,
    agent_name: row.agent_name,
    agent_email: row.agent_email,
    agent_phone: row.agent_phone,
    hero_image_url: row.hero_image_url,
    is_coming_soon: row.is_coming_soon === true,
    status: row.status,
    source_mls: row.source_mls,
    listing_office_name: row.listing_office_name,
    dom_days: row.dom_days,
    property_type: row.property_type,
    bedrooms: row.bedrooms,
    bathrooms_full: row.bathrooms_full,
    bathrooms_half: row.bathrooms_half,
    public_remarks: row.public_remarks,
    post_count: posts.length,
    total_reach: totalReach,
    total_engagements: totalEngagements,
    updated_at: row.updated_at,
    posts,
  };
}
