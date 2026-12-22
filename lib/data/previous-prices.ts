import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The price each property had before its latest reduction, by properties.id.
 * Fails open: a post without it reads "Price reduced" instead of
 * "Price reduced from $949,900".
 */
export async function getPreviousPrices(
  propertyIds: readonly string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (propertyIds.length === 0) return out;
  // The table is newer than the generated types.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = createAdminClient() as any;
  const { data, error } = await supabase
    .from("listing_price_changes")
    .select("property_id, old_price, new_price, changed_at")
    .in("property_id", [...propertyIds])
    .order("changed_at", { ascending: false });
  if (error) {
    console.warn("[previous-prices]", error.message);
    return out;
  }
  type Row = {
    property_id: string | null;
    old_price: number | string | null;
    new_price: number | string | null;
  };
  for (const r of (data ?? []) as Row[]) {
    if (!r.property_id || out.has(r.property_id)) continue;
    const before = Number(r.old_price);
    if (before > 0 && before > Number(r.new_price)) out.set(r.property_id, before);
  }
  return out;
}
