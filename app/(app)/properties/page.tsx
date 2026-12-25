import Link from "next/link";
import { getCurrentProfile } from "@/lib/auth";
import { redirect } from "next/navigation";
import {
  formatCompactNumber,
  formatCurrency,
  formatRelativeTime,
} from "@/lib/format";
import {
  fetchListingsPage,
  LISTINGS_PAGE_SIZE,
  type ListingStatusTab,
  type ListingsPage,
  type PropertySortKey,
} from "@/lib/data/properties-db";
import { listOffices } from "@/lib/data/offices";
import {
  fetchPortalStripsForListings,
  type PortalStrip,
} from "@/lib/data/portal-metrics-db";
import PageHeader from "@/components/PageHeader";
import PortalMetricsStrip from "@/components/portal-metrics/PortalMetricsStrip";
import PropertySortDropdown from "@/components/PropertySortDropdown";
import PropertyOfficeFilter from "@/components/PropertyOfficeFilter";
import PropertySearchBox from "@/components/PropertySearchBox";

export const metadata = { title: "Listings — Alliance Social" };
export const dynamic = "force-dynamic";

const ALLOWED_SORTS: PropertySortKey[] = [
  "newest",
  "oldest",
  "price_desc",
  "price_asc",
  "office_asc",
  "dom_desc",
];

const STATUS_TABS: Array<{ key: ListingStatusTab; label: string }> = [
  { key: "active", label: "Active" },
  { key: "pending", label: "Under contract" },
  { key: "sold", label: "Sold" },
  { key: "expired", label: "Expired" },
  { key: "all", label: "All" },
];

type Params = {
  sort?: string;
  office?: string;
  q?: string;
  status?: string;
  page?: string;
};

interface PageProps {
  searchParams: Promise<Params>;
}

export default async function PropertiesPage({ searchParams }: PageProps) {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");
  const isAdmin = profile.role === "admin";

  const params = await searchParams;
  const sort: PropertySortKey = (ALLOWED_SORTS as string[]).includes(
    params.sort ?? "",
  )
    ? (params.sort as PropertySortKey)
    : "newest";
  const office = params.office ? params.office : null;
  const q = (params.q ?? "").trim();
  // A search with no tab picked looks everywhere, so a sold address is found.
  const status: ListingStatusTab =
    STATUS_TABS.find((t) => t.key === params.status)?.key ??
    (q ? "all" : "active");

  const [listings, offices] = await Promise.all([
    fetchListingsPage({
      status,
      sort,
      office,
      q,
      page: Number.parseInt(params.page ?? "1", 10) || 1,
    }),
    listOffices(),
  ]);
  const officeLabels = offices.map((o) => o.name).filter(Boolean);

  let portalStrips: Map<string, PortalStrip> = new Map();
  try {
    portalStrips = await fetchPortalStripsForListings(
      listings.rows.flatMap((p) =>
        p.source_mls === "cmc" ||
        p.source_mls === "sjsr" ||
        p.source_mls === "bright"
          ? [
              {
                mls_number: p.mls_number,
                source_mls: p.source_mls,
                listing_date: p.listing_date,
              },
            ]
          : [],
      ),
    );
  } catch (e) {
    // Cards render without the strip rather than failing the page.
    console.warn("portal strips batch fetch failed:", (e as Error).message);
  }

  const hrefWith = (patch: Partial<Record<keyof Params, string>>): string => {
    const next = new URLSearchParams();
    const merged: Partial<Record<keyof Params, string>> = {
      status: params.status,
      office: office ?? undefined,
      q: q || undefined,
      sort: params.sort,
      ...patch,
    };
    for (const [k, v] of Object.entries(merged)) if (v) next.set(k, v);
    const qs = next.toString();
    return qs ? `/properties?${qs}` : "/properties";
  };
  const first = (listings.page - 1) * LISTINGS_PAGE_SIZE + 1;
  const last = first + listings.rows.length - 1;

  return (
    <div>
      <PageHeader
        title="Listings"
        actions={
          isAdmin ? (
            <Link
              href="/properties/new"
              className="btn-primary text-sm inline-flex items-center gap-1.5"
            >
              <PlusIcon />
              Add listing
            </Link>
          ) : undefined
        }
      />

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <PropertySearchBox initialValue={q} />
        <PropertySortDropdown value={sort} />
      </div>

      <nav
        aria-label="Listing status"
        className="mb-3 flex items-center gap-1 overflow-x-auto border-b border-neutral-200"
      >
        {STATUS_TABS.map((t) => (
          <Link
            key={t.key}
            href={hrefWith({ status: t.key })}
            aria-current={t.key === status ? "page" : undefined}
            className={
              "whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors " +
              (t.key === status
                ? "border-gold-500 text-neutral-900"
                : "border-transparent text-neutral-600 hover:text-neutral-900")
            }
          >
            {t.label}{" "}
            <span className="tabular-nums text-neutral-500">
              {listings.counts[t.key]}
            </span>
          </Link>
        ))}
      </nav>

      <div className="mb-4">
        <PropertyOfficeFilter options={officeLabels} value={office} />
      </div>

      {listings.rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white px-6 py-10 text-center">
          <div className="text-sm font-medium text-neutral-900">
            {q ? `No listings match "${q}"` : "No listings here"}
          </div>
          {q || office ? (
            <Link
              href="/properties"
              className="mt-2 inline-block text-sm font-medium text-gold-700 hover:text-gold-800"
            >
              Clear filters
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="space-y-2.5">
          {listings.rows.map((p) => (
            <PropertyCard
              key={p.id}
              property={p}
              isAdmin={isAdmin}
              portalStrip={
                portalStrips.get(`${p.source_mls}|${p.mls_number}`) ?? null
              }
            />
          ))}
        </div>
      )}

      {listings.total > 0 ? (
        <div className="mt-6 flex items-center justify-between gap-3 text-sm text-neutral-600">
          <span className="tabular-nums">
            {first} to {last} of {listings.total}
          </span>
          {listings.page_count > 1 ? (
            <div className="flex items-center gap-2">
              <PageLink
                href={hrefWith({ page: String(listings.page - 1) })}
                disabled={listings.page <= 1}
              >
                Previous
              </PageLink>
              <PageLink
                href={hrefWith({ page: String(listings.page + 1) })}
                disabled={listings.page >= listings.page_count}
              >
                Next
              </PageLink>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function PageLink({
  href,
  disabled,
  children,
}: {
  href: string;
  disabled: boolean;
  children: React.ReactNode;
}) {
  if (disabled) {
    return (
      <span
        aria-disabled="true"
        className="rounded-md border border-neutral-200 px-3 py-1.5 text-neutral-300"
      >
        {children}
      </span>
    );
  }
  return (
    <Link
      href={href}
      className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 font-medium text-neutral-800 hover:border-gold-400"
    >
      {children}
    </Link>
  );
}

interface PropertyCardProps {
  property: ListingsPage["rows"][number];
  isAdmin: boolean;
  /** 5-slot portal strip data, or null when no ListTrac coverage. */
  portalStrip: PortalStrip | null;
}

/**
 * Compact single-listing-per-row card. Hero is 200px wide on the left.
 * Right side is a dense 3-row layout: title block, fact chips + agent/office
 * line, and a footer that combines stats + remarks toggle + actions.
 *
 * The vertical height is roughly 2/3 of the previous design — exploits the
 * wider canvas (max-w-7xl) by going horizontal instead of stacking.
 */
function PropertyCard({ property, isAdmin, portalStrip }: PropertyCardProps) {
  const synced = property.updated_at ? new Date(property.updated_at) : null;
  const syncedOk =
    synced && !Number.isNaN(synced.getTime()) && synced.getTime() > 0;
  const bathsDisplay = formatBaths(
    property.bathrooms_full,
    property.bathrooms_half,
  );
  const cityState = [property.city, property.state, property.zip]
    .filter(Boolean)
    .join(", ");

  return (
    <article className="relative group rounded-xl border border-neutral-200 bg-white shadow-card hover:shadow-card-hover hover:border-gold-300 transition-all overflow-hidden">
      <Link
        href={`/properties/${encodeURIComponent(property.mls_number)}`}
        className="absolute inset-0 z-0 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-gold-500/40"
        aria-label={`Open ${property.address ?? property.mls_number}`}
      />

      <div className="relative pointer-events-none flex flex-col sm:flex-row">
        {/* Hero — compact left rail */}
        <div className="relative shrink-0 w-full sm:w-48 md:w-52 aspect-[4/3] sm:aspect-auto sm:min-h-[160px] bg-neutral-100">
          {property.hero_image_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={property.hero_image_url}
              alt=""
              className="absolute inset-0 w-full h-full object-cover"
              loading="lazy"
            />
          ) : (
            <div className="absolute inset-0 grid place-items-center text-neutral-300">
              <HouseIcon />
            </div>
          )}
          {/* Subtle gradient overlay so the status pill always reads */}
          <div className="absolute inset-x-0 top-0 h-12 bg-gradient-to-b from-black/25 to-transparent pointer-events-none" />
          <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1">
            <StatusPill status={property.status} />
            {property.is_coming_soon ? <ComingSoonPill /> : null}
          </span>
          {property.source_mls ? (
            <span className="absolute top-1.5 right-1.5 inline-flex items-center rounded-md bg-neutral-900/85 backdrop-blur px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
              {property.source_mls.toUpperCase()}
            </span>
          ) : null}
        </div>

        {/* Body */}
        <div className="flex-1 min-w-0 px-4 py-3">
          {/* Top row — MLS#, address/city, price */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-neutral-500">
                <span className="font-mono">MLS {property.mls_number}</span>
                {property.property_type ? (
                  <>
                    <span className="text-neutral-300">·</span>
                    <span className="text-neutral-500">
                      {property.property_type}
                    </span>
                  </>
                ) : null}
              </div>
              <h3 className="mt-0.5 text-base font-semibold text-neutral-900 truncate leading-tight">
                {property.address ?? "—"}
              </h3>
              {cityState ? (
                <div className="text-[12px] text-neutral-500 truncate">
                  {cityState}
                </div>
              ) : null}
            </div>
            {property.list_price ? (
              <div className="shrink-0 text-right">
                <div className="text-lg md:text-xl font-semibold tabular-nums bg-gradient-to-r from-gold-700 to-gold-600 bg-clip-text text-transparent leading-tight">
                  {formatCurrency(Number(property.list_price))}
                </div>
                {property.dom_days !== null ? (
                  <div className="text-[11px] text-neutral-500 uppercase tracking-wide">
                    {property.dom_days}d on market
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Middle row — fact chips + agent/office on the same line */}
          <div className="mt-2 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex flex-wrap items-center gap-1">
              {property.bedrooms !== null ? (
                <FactPill label={`${property.bedrooms} BR`} />
              ) : null}
              {bathsDisplay ? <FactPill label={`${bathsDisplay} BA`} /> : null}
              {property.dom_days !== null && !property.list_price ? (
                <FactPill label={`${property.dom_days}d`} muted />
              ) : null}
            </div>
            <div className="text-[12px] text-neutral-600 truncate flex items-center gap-3 min-w-0">
              {property.agent_name ? (
                <span className="truncate">
                  <span className="text-neutral-400 mr-1">Agent</span>
                  {property.agent_name}
                </span>
              ) : null}
              <span className="truncate">
                <span className="text-neutral-400 mr-1">Office</span>
                {property.office_label}
              </span>
              {property.buyer_side ? (
                <span className="shrink-0 rounded-md bg-neutral-100 px-1.5 py-0.5 font-medium text-neutral-700">
                  Buyer side
                </span>
              ) : null}
            </div>
          </div>

          {/* MLS remarks toggle — pointer-events-auto so the card link doesn't
              eat the click. Compact button-style summary. */}
          {property.public_remarks ? (
            <details className="mt-2 pointer-events-auto group/remarks">
              <summary className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-600 hover:text-neutral-900 cursor-pointer select-none list-none">
                <ChevronToggle />
                <span className="group-open/remarks:hidden">MLS remarks</span>
                <span className="hidden group-open/remarks:inline">
                  Hide remarks
                </span>
              </summary>
              <div className="mt-1.5 max-h-56 overflow-y-auto rounded-md border border-neutral-200 bg-gradient-to-br from-gold-50/50 to-neutral-50/30 p-2.5 text-[12px] leading-relaxed text-neutral-800 whitespace-pre-line">
                {property.public_remarks}
              </div>
            </details>
          ) : null}

          {/* Portal strip — 5-slot views breakdown across Zillow / Realtor /
              Trulia / CIH / Other Portals. pointer-events-auto so the title-attribute
              tooltips on each chip are reachable even though the card link
              covers the article. */}
          {portalStrip ? (
            <div className="mt-2 pointer-events-auto">
              <PortalMetricsStrip strip={portalStrip} variant="card" />
            </div>
          ) : null}

          {/* Footer — stats inline + meta + open */}
          <div className="mt-2.5 pt-2 border-t border-neutral-100 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-4 text-[12px]">
              <InlineStat
                label="Posts"
                value={property.post_count.toString()}
              />
              <InlineStat
                label="Views"
                value={formatCompactNumber(property.total_reach)}
              />
              <InlineStat
                label="Engagements"
                value={formatCompactNumber(property.total_engagements)}
              />
            </div>
            <div className="flex items-center gap-3 text-[12px]">
              <span className="text-neutral-400">
                {syncedOk
                  ? `Updated ${formatRelativeTime(property.updated_at)}`
                  : "Not yet synced"}
              </span>
              {isAdmin ? (
                <Link
                  href={`/properties/${encodeURIComponent(property.mls_number)}/edit`}
                  className="pointer-events-auto text-neutral-600 hover:text-neutral-900 underline-offset-2 hover:underline"
                >
                  Edit
                </Link>
              ) : null}
              <span className="text-gold-700 group-hover:text-gold-800 font-semibold inline-flex items-center gap-0.5">
                Open
                <ChevronRight />
              </span>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

function formatBaths(full: number | null, half: number | null): string | null {
  if (full === null && half === null) return null;
  const f = full ?? 0;
  const h = half ?? 0;
  if (h === 0) return String(f);
  return (f + h * 0.5).toString();
}

function FactPill({ label, muted }: { label: string; muted?: boolean }) {
  return (
    <span
      className={
        "inline-flex items-center rounded-md ring-1 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums " +
        (muted
          ? "bg-neutral-50 text-neutral-600 ring-neutral-200"
          : "bg-gold-50 text-gold-800 ring-gold-200")
      }
    >
      {label}
    </span>
  );
}

function InlineStat({ label, value }: { label: string; value: string }) {
  return (
    <span className="inline-flex items-baseline gap-1 tabular-nums">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
        {label}
      </span>
      <span className="text-sm font-semibold text-neutral-900">{value}</span>
    </span>
  );
}

const STATUS_CLASS: Record<string, string> = {
  active: "bg-emerald-50/95 text-emerald-700 ring-emerald-200",
  pending: "bg-amber-50/95 text-amber-700 ring-amber-200",
  sold: "bg-neutral-100/95 text-neutral-700 ring-neutral-200",
  expired: "bg-rose-50/95 text-rose-700 ring-rose-200",
};

function ComingSoonPill() {
  return (
    <span className="shrink-0 inline-flex items-center rounded-full ring-1 px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur bg-neutral-900/90 text-gold-400 ring-neutral-700">
      Coming Soon
    </span>
  );
}

function StatusPill({ status }: { status: string }) {
  const cls =
    STATUS_CLASS[status] ?? "bg-neutral-100/95 text-neutral-700 ring-neutral-200";
  const label =
    status === "pending"
      ? "Under contract"
      : status.charAt(0).toUpperCase() + status.slice(1);
  return (
    <span
      className={
        "shrink-0 inline-flex items-center rounded-full ring-1 px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur " +
        cls
      }
    >
      {label}
    </span>
  );
}

function HouseIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-10 h-10" fill="none" aria-hidden="true">
      <path
        d="M3 11l9-7 9 7M5 9.6V20a1 1 0 001 1h4v-6h4v6h4a1 1 0 001-1V9.6"
        stroke="currentColor"
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="w-3.5 h-3.5"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M12 5v14M5 12h14"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
      />
    </svg>
  );
}

function ChevronRight() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="w-3 h-3"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M9 6l6 6-6 6"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronToggle() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="w-2.5 h-2.5 transition-transform group-open/remarks:rotate-90"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M9 6l6 6-6 6"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
