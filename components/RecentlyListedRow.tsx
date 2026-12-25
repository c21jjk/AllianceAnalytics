"use client";

import { useEffect, useState } from "react";
import { useShowMore } from "./ShowMore";
import { officeName } from "@/lib/office-names";
import Link from "next/link";
import type { ListingNeedingPosts } from "@/lib/data/listings-needing-posts";
import ListingsFilterChips from "./ListingsFilterChips";
import NeedsPostsCard from "./NeedsPostsCard";
import BuildRoundupLink from "./BuildRoundupLink";
import { MILESTONE_FLOOR_EMPTY_COPY } from "@/lib/dashboard-window";

interface RecentlyListedRowProps {
  listings: ListingNeedingPosts[];
  /** Currently active office filter short_code, when one is set. */
  officeShortCode?: string | null;
  /**
   * Active status filter — drives both the heading copy and which chip is
   * highlighted. Defaults to "needs_only" when omitted.
   */
  statusFilter?: "needs_only" | "all";
  /** Count of listings first seen in the last 24h. Drives the "X new" badge. */
  freshCount?: number;
  className?: string;
}

/** localStorage key for the collapsed-state preference.
 *  Recently Listed defaults to EXPANDED — it's the focus surface (new
 *  listings need posts). Stored "1" = user explicitly collapsed. */
const COLLAPSED_KEY = "recent-listings-collapsed";

/**
 * Dashboard "Recently Listed — needs coverage" card (renamed from
 * NeedsPostsRow for symmetry with UnderContractRow + RecentlySoldRow).
 * Lives in the left column of the milestones grid on the dashboard.
 *
 * Each row shows hero thumb, address, price, days, missing-platform chips,
 * MLS# copy chip, and a Status menu (Mark as posted / Dismiss / Reset).
 *
 * Filter chip lets the user toggle between "Needs attention" (default —
 * only listings still requiring action) and "All" (every recent listing
 * with its status banner). The chip rewrites the ?listings= URL param so
 * the server-side fetch happens with the right status_filter value.
 *
 * The whole section is collapsible — a chevron toggle in the header hides
 * the list so the user can focus on the post stream below. State persists
 * across reloads via localStorage so the dashboard remembers your choice.
 */
export default function RecentlyListedRow({
  listings,
  officeShortCode,
  statusFilter = "needs_only",
  freshCount = 0,
  className,
}: RecentlyListedRowProps) {
  // 2026-10-16 (John): the card always renders, even with nothing left to
  // post, so an empty card reads as "all caught up" instead of vanishing.
  const emptyCopy =
    statusFilter === "needs_only" ? "All caught up." : MILESTONE_FLOOR_EMPTY_COPY;

  // Collapsed state — Recently Listed defaults to EXPANDED so new listings
  // stay in Larissa's eye line. localStorage "1" means the user explicitly
  // collapsed this card and wants it kept collapsed across reloads.
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [hydrated, setHydrated] = useState<boolean>(false);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(COLLAPSED_KEY);
      if (stored === "1") setCollapsed(true);
    } catch {
      // localStorage unavailable (Safari private mode etc.) — fall back to
      // session-only state, no persistence.
    }
    setHydrated(true);
  }, []);

  function handleToggle() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0");
    } catch {
      // ignore — see above
    }
  }

  const { visible, moreButton } = useShowMore(listings, 5);
  const scope = officeShortCode ? ` (${officeName(officeShortCode)})` : "";

  return (
    <section
      className={`rounded-2xl border border-gold-200 bg-gold-50/40 p-4 shadow-card ${className ?? ""}`}
      aria-label="Recent listings"
    >
      <header className="flex items-center justify-between gap-3 flex-wrap">
        <button
          type="button"
          onClick={handleToggle}
          aria-expanded={!collapsed}
          aria-controls="recent-listings-body"
          className="group min-w-0 flex items-start gap-2 text-left -ml-1 rounded-md px-1 py-0.5 hover:bg-gold-100/60 transition-colors flex-1"
        >
          <ChevronIcon collapsed={collapsed} />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-neutral-900 inline-flex items-center flex-wrap gap-2">
              Recently Listed
              <span className="text-neutral-400 font-normal">
                · needs a post{scope}
              </span>
              {freshCount > 0 ? <FreshBadge count={freshCount} /> : null}
              {collapsed && freshCount === 0 ? (
                <span className="inline-flex items-center rounded-full bg-gold-200/70 ring-1 ring-gold-300 px-2 py-0.5 text-[12px] font-medium text-gold-800 tabular-nums">
                  {listings.length}
                </span>
              ) : null}
            </h2>
            {/* 2026-08-05 (John): the how-it-works subtitle is gone from every
                milestone card. "Tick the checkbox once one is made, or leave
                it — cards also drop off automatically…" was onboarding copy
                that reads as noise once you know the tool. The count already
                lives in the heading; the controls explain themselves. */}
          </div>
        </button>
        {/* 2026-10-09 (John) — weekly Just Listed roundup. Singles stay;
            each row keeps its own build button. Sits on the title row at the
            right edge so it lines up with Recently Sold's Build Roundup. */}
        {listings.length >= 1 ? (
          <BuildRoundupLink
            href="/post-builder/roundup/just-listed"
            label="Just Listed"
            count={
              listings.filter((l) => l.promotion_status === "needs_post")
                .length
            }
          />
        ) : null}
        {/* Filter chips on their own row under the title. */}
        {!collapsed ? (
          <div className="w-full flex items-center gap-3">
            <ListingsFilterChips current={statusFilter} />
            <Link
              href="/settings/promotions"
              className="text-[12px] font-medium text-neutral-600 hover:text-neutral-900 underline-offset-2 hover:underline"
            >
              Dismissed
            </Link>
          </div>
        ) : null}
      </header>

      {/* Render the body only when expanded. Guard with `hydrated` so SSR's
          default (expanded) doesn't briefly flash a body that's about to
          collapse — once hydrated, collapsed users see no flicker. */}
      {!collapsed && hydrated ? (
        <div id="recent-listings-body" className="mt-3">
          {listings.length === 0 ? (
            <div className="rounded-md bg-white/60 border border-dashed border-neutral-300 px-3 py-4 text-center text-xs text-neutral-500">
              {emptyCopy}
            </div>
          ) : (
            <>
            <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {visible.map((listing, idx) => (
                <li key={listing.id}>
                  <NeedsPostsCard listing={listing} isFirst={idx === 0} />
                </li>
              ))}
            </ul>
            {moreButton}
            </>
          )}
        </div>
      ) : null}
      {/* SSR fallback: before hydration, render the body anyway so server
          HTML matches the default (expanded) state. The useEffect collapses
          it on next tick if localStorage says so. */}
      {!hydrated ? (
        <div id="recent-listings-body" className="mt-3">
          {listings.length === 0 ? (
            <div className="rounded-md bg-white/60 border border-dashed border-neutral-300 px-3 py-4 text-center text-xs text-neutral-500">
              {emptyCopy}
            </div>
          ) : (
            <>
            <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {visible.map((listing, idx) => (
                <li key={listing.id}>
                  <NeedsPostsCard listing={listing} isFirst={idx === 0} />
                </li>
              ))}
            </ul>
            {moreButton}
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}

function FreshBadge({ count }: { count: number }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-gold-100 ring-1 ring-gold-300 px-2 py-0.5 text-[12px] font-semibold text-gold-800 tabular-nums"
      aria-label={`${count} new in the last 24 hours`}
    >
      <span
        aria-hidden="true"
        className="inline-block w-1.5 h-1.5 rounded-full bg-gold-500 animate-pulse"
      />
      {count} new
    </span>
  );
}

function ChevronIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`w-4 h-4 mt-0.5 text-neutral-500 group-hover:text-neutral-700 transition-transform shrink-0 ${
        collapsed ? "-rotate-90" : "rotate-0"
      }`}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}
