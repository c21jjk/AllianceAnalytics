import Link from "next/link";
import { requireUser } from "@/lib/auth";
import {
  getReportActivity,
  type RecentSend,
} from "@/lib/data/reports-overview";
import { fetchOwnerStoryIndex } from "@/lib/data/owner-story-index";
import {
  formatCompactNumber,
  formatCurrency,
  formatNumber,
  formatRelativeTime,
} from "@/lib/format";
import PageHeader from "@/components/PageHeader";
import OwnerStoryIndexTable from "@/components/OwnerStoryIndexTable";

export const metadata = { title: "Reports — Alliance Social" };
export const dynamic = "force-dynamic";

interface ReportsPageProps {
  searchParams?: Promise<{ view?: string | string[] }>;
}

/**
 * Two views: Report activity (what went out, last 30 days) and Owner Stories
 * (`?view=stories`, one link per listing; /stories redirects there).
 */
export default async function ReportsPage({ searchParams }: ReportsPageProps) {
  await requireUser();

  const sp = (await searchParams) ?? {};
  const rawView = Array.isArray(sp.view) ? sp.view[0] : sp.view;
  const view: "overview" | "stories" =
    rawView === "stories" ? "stories" : "overview";

  return (
    <div className="space-y-6">
      <PageHeader title="Reports" />
      <ReportsViewTabs current={view} />
      {view === "stories" ? (
        <OwnerStoryIndexTable rows={await fetchOwnerStoryIndex()} />
      ) : (
        <Activity />
      )}
    </div>
  );
}

async function Activity() {
  const { activity: a, recent } = await getReportActivity(30);
  const tiles = [
    { label: "Reports emailed", value: formatNumber(a.emails_sent) },
    { label: "Listings covered", value: formatNumber(a.listings_covered) },
    { label: "Social views", value: formatCompactNumber(a.social_views) },
    { label: "Portal views", value: formatCompactNumber(a.portal_views) },
    { label: "Report opens", value: formatNumber(a.page_opens) },
  ];
  return (
    <>
      <section className="rounded-xl border border-gold-200 bg-gradient-to-br from-gold-50 via-white to-white shadow-card p-6 md:p-8 space-y-6">
        <p className="max-w-3xl text-lg md:text-xl font-semibold tracking-tight text-neutral-900 leading-relaxed">
          {`In the last ${a.window_days} days, Alliance emailed ${formatNumber(a.emails_sent)} listing reports covering ${formatNumber(a.listings_covered)} listings and ${formatCurrency(a.inventory_usd)} of inventory.`}
        </p>
        <dl className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {tiles.map((t) => (
            <div
              key={t.label}
              className="rounded-lg border border-gold-200 bg-white/70 p-4"
            >
              <dt className="text-xs font-medium text-neutral-600">{t.label}</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums text-neutral-900">
                {t.value}
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-neutral-600">
          {formatNumber(a.to_agents)} to agents, {formatNumber(a.to_sellers)} to
          sellers
          {a.not_delivered > 0
            ? `, ${formatNumber(a.not_delivered)} not delivered`
            : ""}
          .
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold tracking-tight text-neutral-900">
          Recent reports
        </h2>
        <RecentSendsTable rows={recent} />
      </section>
    </>
  );
}

function RecentSendsTable({ rows }: { rows: RecentSend[] }) {
  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-neutral-300 bg-white px-5 py-8 text-center text-sm text-neutral-600">
        No reports sent in the last 30 days.
      </div>
    );
  }
  const th =
    "px-5 py-3 text-left text-xs font-medium text-neutral-600 whitespace-nowrap";
  return (
    <div className="rounded-xl border border-neutral-200 bg-white shadow-card overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-neutral-200 bg-neutral-50">
          <tr>
            <th className={th}>Listing</th>
            <th className={th}>Sent to</th>
            <th className={th}>When</th>
            <th className={th}>Status</th>
            <th className={th}>
              <span className="sr-only">Report</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-200">
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="px-5 py-3">
                <div className="font-medium text-neutral-900">
                  {r.address ?? "Unknown listing"}
                </div>
                {r.mls_number ? (
                  <div className="text-xs text-neutral-600">
                    MLS {r.mls_number}
                  </div>
                ) : null}
              </td>
              <td className="px-5 py-3">
                <div className="text-neutral-900">
                  {r.audience === "seller"
                    ? maskEmail(r.recipient_email)
                    : r.recipient_email}
                </div>
                <div className="text-xs text-neutral-600">
                  {r.audience === "seller" ? "Seller" : "Agent"}
                </div>
              </td>
              <td className="px-5 py-3 text-neutral-700 whitespace-nowrap">
                {formatRelativeTime(r.sent_at)}
              </td>
              <td className="px-5 py-3 whitespace-nowrap">
                {r.error ? (
                  <span className="font-medium text-rose-700" title={r.error}>
                    Not delivered
                  </span>
                ) : r.opens > 0 ? (
                  <span className="font-medium text-emerald-700">
                    Opened {r.opens}x
                  </span>
                ) : (
                  <span className="text-neutral-700">Sent</span>
                )}
              </td>
              <td className="px-5 py-3 text-right">
                {r.story_url_path ? (
                  <Link
                    href={r.story_url_path}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-gold-700 hover:text-gold-800 hover:underline"
                  >
                    View
                  </Link>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "john.doe@gmail.com" -> "j*******@gmail.com" */
function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return email;
  return `${local[0]}${"*".repeat(Math.max(1, local.length - 1))}@${domain}`;
}

/**
 * Segmented control that swaps the page between the aggregate report numbers
 * and the per-listing Owner Story index. Plain links rather than client state
 * so each view is a real, shareable URL and stays server-rendered.
 */
function ReportsViewTabs({ current }: { current: "overview" | "stories" }) {
  const tabs: Array<{ key: "overview" | "stories"; label: string; href: string }> =
    [
      { key: "overview", label: "Report activity", href: "/reports" },
      { key: "stories", label: "Owner Stories", href: "/reports?view=stories" },
    ];
  return (
    <div
      role="tablist"
      aria-label="Reports view"
      className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-50 p-1"
    >
      {tabs.map((tab) => {
        const active = tab.key === current;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            role="tab"
            aria-selected={active}
            className={
              active
                ? "rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-neutral-900 shadow-sm"
                : "rounded-md px-3 py-1.5 text-xs font-medium text-neutral-600 hover:text-neutral-900"
            }
          >
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}
