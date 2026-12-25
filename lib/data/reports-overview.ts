import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { viewsOf } from "@/lib/data/post-metrics";

/**
 * Data for Reports > Report activity.
 *
 * Reads the Owner Story sends (owner_story_email_sends = agents,
 * owner_story_seller_sends = sellers) and the page opens. The previous version
 * read `reports.generated_at` and `report_deliveries`, which belong to the
 * retired one-off Seller Report, so the page showed zeros while real reports
 * went out every Monday.
 */

interface SendRow {
  id: string;
  report_id: string;
  property_id: string;
  recipient_email: string;
  portal_views: number | null;
  sent_at: string;
  last_error: string | null;
}

export interface ReportActivity {
  window_days: number;
  /** Emails that went out without an error. */
  emails_sent: number;
  to_agents: number;
  to_sellers: number;
  not_delivered: number;
  listings_covered: number;
  /** Combined list price of the covered listings. */
  inventory_usd: number;
  /** Views on every post tied to a covered listing. Each post counts once. */
  social_views: number;
  /** Zillow, Realtor and other portals, latest figure per listing. */
  portal_views: number;
  /** Owner Story page opens in the window. */
  page_opens: number;
}

export interface RecentSend {
  id: string;
  mls_number: string | null;
  address: string | null;
  audience: "agent" | "seller";
  recipient_email: string;
  sent_at: string;
  error: string | null;
  /** Story page opens since this email went out. */
  opens: number;
  story_url_path: string | null;
}

// These tables aren't in the generated Database type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function untyped(): any {
  return createAdminClient();
}

function loadSends(table: string, sinceIso: string) {
  const sb = untyped();
  return fetchAllRows<SendRow>(`reports/${table}`, (from, to) =>
    sb
      .from(table)
      .select(
        "id, report_id, property_id, recipient_email, portal_views, sent_at, last_error",
      )
      .gte("sent_at", sinceIso)
      .order("sent_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to),
  );
}

export async function getReportActivity(
  windowDays: number,
  recentLimit = 25,
): Promise<{ activity: ReportActivity; recent: RecentSend[] }> {
  const sb = untyped();
  const sinceIso = new Date(Date.now() - windowDays * 86_400_000).toISOString();

  const [agent, seller, views] = await Promise.all([
    loadSends("owner_story_email_sends", sinceIso),
    loadSends("owner_story_seller_sends", sinceIso),
    fetchAllRows<{ report_id: string; viewed_at: string }>(
      "reports/story-views",
      (from, to) =>
        sb
          .from("owner_story_views")
          .select("report_id, viewed_at")
          .gte("viewed_at", sinceIso)
          .order("viewed_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
    ),
  ]);

  const sends = [
    ...agent.data.map((s) => ({ ...s, audience: "agent" as const })),
    ...seller.data.map((s) => ({ ...s, audience: "seller" as const })),
  ].sort((a, b) => (a.sent_at < b.sent_at ? 1 : -1));
  const delivered = sends.filter((s) => !s.last_error);

  // Newest first, so the first row per listing holds its latest portal total.
  const portalByListing = new Map<string, number>();
  for (const s of delivered) {
    if (!portalByListing.has(s.property_id)) {
      portalByListing.set(s.property_id, Number(s.portal_views) || 0);
    }
  }
  const covered = Array.from(portalByListing.keys());
  const recentRows = sends.slice(0, recentLimit);
  const propertyIds = Array.from(
    new Set([...covered, ...recentRows.map((s) => s.property_id)]),
  );

  const [props, posts, tokens] = await Promise.all([
    propertyIds.length
      ? sb
          .from("properties")
          .select("id, mls_number, address, list_price")
          .in("id", propertyIds)
      : { data: [] },
    covered.length
      ? fetchAllRows<{ metrics: Record<string, unknown> | null }>(
          "reports/posts",
          (from, to) =>
            sb
              .from("posts")
              .select("id, metrics")
              .in("property_id", covered)
              .order("id", { ascending: true })
              .range(from, to),
        )
      : { data: [], error: null },
    recentRows.length
      ? sb
          .from("reports")
          .select("id, report_token")
          .in("id", Array.from(new Set(recentRows.map((s) => s.report_id))))
      : { data: [] },
  ]);

  type Prop = {
    id: string;
    mls_number: string;
    address: string | null;
    list_price: number | null;
  };
  const propById = new Map(
    ((props.data ?? []) as Prop[]).map((p) => [p.id, p]),
  );
  const tokenByReport = new Map(
    ((tokens.data ?? []) as { id: string; report_token: string }[]).map((r) => [
      r.id,
      r.report_token,
    ]),
  );

  return {
    activity: {
      window_days: windowDays,
      emails_sent: delivered.length,
      to_agents: delivered.filter((s) => s.audience === "agent").length,
      to_sellers: delivered.filter((s) => s.audience === "seller").length,
      not_delivered: sends.length - delivered.length,
      listings_covered: covered.length,
      inventory_usd: covered.reduce(
        (sum, id) => sum + (Number(propById.get(id)?.list_price) || 0),
        0,
      ),
      social_views: posts.data.reduce(
        (sum, p) => sum + viewsOf(p.metrics ?? {}),
        0,
      ),
      portal_views: Array.from(portalByListing.values()).reduce(
        (a, b) => a + b,
        0,
      ),
      page_opens: views.data.length,
    },
    recent: recentRows.map((s) => {
      const token = tokenByReport.get(s.report_id);
      return {
        id: `${s.audience}-${s.id}`,
        mls_number: propById.get(s.property_id)?.mls_number ?? null,
        address: propById.get(s.property_id)?.address ?? null,
        audience: s.audience,
        recipient_email: s.recipient_email,
        sent_at: s.sent_at,
        error: s.last_error,
        opens: s.last_error
          ? 0
          : views.data.filter(
              (v) => v.report_id === s.report_id && v.viewed_at >= s.sent_at,
            ).length,
        story_url_path: token ? `/home/${token}` : null,
      };
    }),
  };
}
