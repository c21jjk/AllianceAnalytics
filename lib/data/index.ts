import "server-only";
import type { AccountHealth, Post } from "@/lib/types/post";
import {
  POSTS as FIXTURE_POSTS,
  ACCOUNT_HEALTH as FIXTURE_HEALTH,
  findPost as findFixturePost,
  PROPERTIES_BY_MLS,
  postsForMls,
} from "@/lib/fixtures/posts";
import type {
} from "./properties-db";

/**
 * Single entry point for page components to fetch posts + account health.
 *
 * Auto-detects: tries Supabase first; falls back to fixtures if the DB
 * returns 0 rows (cold-start case) OR if the admin client isn't configured
 * (preview deploys without service-role-key, etc).
 *
 * No env var required — the presence of real rows in the DB is what flips
 * the dashboard from mock to live.
 *
 * To force fixtures (for screenshots, demos, etc) set:
 *   ALLIANCE_DATA_SOURCE=fixtures
 */
function isForcedFixtures(): boolean {
  return process.env.ALLIANCE_DATA_SOURCE?.toLowerCase() === "fixtures";
}

export interface GetPostsOptions {
  office_short_code?: string | null;
  /** Inclusive lower bound on posted_at (ISO). */
  since?: string | null;
  /** "recent" (default) = posted_at DESC. "activity" = reach DESC. */
  sort?: "recent" | "activity";
}

export async function getPosts(opts: GetPostsOptions = {}): Promise<Post[]> {
  if (isForcedFixtures()) {
    // Apply same filters in-memory against fixtures so demo mode behaves
    // like prod from the caller's perspective.
    let rows = FIXTURE_POSTS;
    if (opts.since) {
      const cutoff = new Date(opts.since).getTime();
      rows = rows.filter(
        (p) => new Date(p.posted_at).getTime() >= cutoff,
      );
    }
    return rows;
  }
  try {
    const { fetchPosts } = await import("./posts-db");
    const rows = await fetchPosts({
      office_short_code: opts.office_short_code ?? null,
      since: opts.since ?? null,
      sort: opts.sort ?? "recent",
    });
    // Only fall back to fixtures when called with NO filter and DB is empty.
    if (
      rows.length === 0 &&
      !opts.office_short_code &&
      !opts.since
    ) {
      return FIXTURE_POSTS;
    }
    return rows;
  } catch (e) {
    console.error("getPosts: falling back to fixtures —", e);
    return FIXTURE_POSTS;
  }
}

export async function getPostById(id: string): Promise<Post | undefined> {
  if (isForcedFixtures()) return findFixturePost(id);
  try {
    const { fetchPostById } = await import("./posts-db");
    const post = await fetchPostById(id);
    if (post) return post;
    // Fall back to fixtures only if the id matches a fixture id (for cold-start)
    return findFixturePost(id);
  } catch (e) {
    console.error("getPostById: falling back to fixtures —", e);
    return findFixturePost(id);
  }
}

/**
 * Top-of-dashboard KPI strip aggregates. Live DB always — no fixture
 * fallback because an empty DB legitimately means "0 reach this week".
 */
export async function getCompanyAnalytics(opts: {
  days: number;
  office_short_code?: string | null;
}) {
  const { fetchCompanyAnalytics } = await import("./posts-db");
  return fetchCompanyAnalytics(opts);
}

/** Per-platform + total follower counts with WoW delta for the Followers tile. */
export async function getFollowerSummary(days: number) {
  const { fetchFollowerSummary } = await import("./posts-db");
  return fetchFollowerSummary(days);
}

export async function getAccountHealth(): Promise<AccountHealth[]> {
  if (isForcedFixtures()) return FIXTURE_HEALTH;
  try {
    const { fetchAccountHealth } = await import("./posts-db");
    const rows = await fetchAccountHealth();
    if (rows.length === 0) return FIXTURE_HEALTH;
    return rows;
  } catch (e) {
    console.error("getAccountHealth: falling back to fixtures —", e);
    return FIXTURE_HEALTH;
  }
}

/**
 * MLS feed sync health for the dashboard sync bar. Returns CMC, SJSR, Bright
 * rows. Never throws — returns [] on any error so the bar renders even when
 * the mls_feeds query is misbehaving.
 */
export async function getMlsFeedHealth() {
  try {
    const { fetchMlsFeedHealth } = await import("./posts-db");
    return await fetchMlsFeedHealth();
  } catch (e) {
    console.error("getMlsFeedHealth: returning empty —", e);
    return [];
  }
}
