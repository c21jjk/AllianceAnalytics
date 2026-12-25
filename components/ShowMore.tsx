"use client";

import { useState } from "react";

/**
 * Shows the first `initial` items of a list plus a button for the rest.
 * With `step`, each click adds that many; without it, one click shows all.
 */
export function useShowMore<T>(
  items: T[],
  initial: number,
  step?: number,
): { visible: T[]; moreButton: React.ReactNode } {
  const [limit, setLimit] = useState(initial);
  const hidden = items.length - limit;
  return {
    visible: items.slice(0, limit),
    moreButton:
      hidden > 0 ? (
        <button
          type="button"
          onClick={() => setLimit(step ? limit + step : items.length)}
          className="mt-3 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:border-gold-400 hover:text-neutral-900 transition-colors"
        >
          {step && hidden > step
            ? `Show ${step} more (${hidden} left)`
            : `Show ${hidden} more`}
        </button>
      ) : null,
  };
}
