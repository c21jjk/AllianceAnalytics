import { requireAdmin } from "@/lib/auth";
import { fetchOutboxOverview } from "@/lib/data/agent-outbox-db";
import type { AgentOutboxRow } from "@/lib/data/agent-outbox-shared";
import { formatRelativeTime } from "@/lib/format";
import PageHeader from "@/components/PageHeader";
import AgentOutboxTable from "@/components/AgentOutboxTable";

export const metadata = { title: "Agent Outbox — Alliance Social" };
export const dynamic = "force-dynamic";

/**
 * Agent Outbox (admin). Agents are emailed automatically when a post about
 * their listing goes live, so this page leads with the ones that didn't get
 * through, then optional status-change notes, then the sent log.
 */
export default async function OutboxPage() {
  await requireAdmin();
  const { attention, flips, sent } = await fetchOutboxOverview();

  return (
    <div className="space-y-8">
      <PageHeader
        title="Agent Outbox"
        description={`${sent.length} agent emails sent in the last 30 days.`}
      />

      <Section title="Needs attention" count={attention.length}>
        <AgentOutboxTable
          rows={attention}
          empty="Every agent was emailed about their posts."
        />
      </Section>

      <Section title="Under contract and sold, last 14 days" count={flips.length}>
        <AgentOutboxTable rows={flips} empty="No status changes." />
      </Section>

      <Section title="Sent" count={sent.length}>
        <SentList rows={sent.slice(0, 50)} />
      </Section>
    </div>
  );
}

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold tracking-tight text-neutral-900">
        {title}{" "}
        <span className="font-normal tabular-nums text-neutral-500">{count}</span>
      </h2>
      {children}
    </section>
  );
}

function SentList({ rows }: { rows: AgentOutboxRow[] }) {
  if (rows.length === 0) {
    return <p className="text-sm text-neutral-600">Nothing sent yet.</p>;
  }
  return (
    <ul className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white shadow-card">
      {rows.map((r) => (
        <li
          key={r.id}
          className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-2.5 text-sm"
        >
          <span className="font-medium text-neutral-900">
            {r.property_address ?? r.property_mls ?? "Unknown listing"}
          </span>
          <span className="text-neutral-600">
            {r.agent_name ?? r.agent_email} ·{" "}
            {formatRelativeTime(r.sent_at ?? r.created_at)}
          </span>
        </li>
      ))}
    </ul>
  );
}
