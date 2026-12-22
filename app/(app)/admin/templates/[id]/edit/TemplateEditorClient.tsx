"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import TemplateCanvasEditor from "./TemplateCanvasEditor";
import type { TemplateDefinition } from "@/lib/template-builder";
import { FEED_FORMAT, type PostBuilderListing, type PostFormat } from "@/lib/post-builder/types";

/**
 * Template editor entry — opens straight into Studio.
 *
 * There is no format picker (John, 2026-05-30). Studio opens the design the
 * template already has: its feed design first, then an older square, then a
 * story. A new template starts at 4:5. Closing Studio returns to the template
 * detail page.
 */

const OPEN_ORDER: PostFormat[] = ["portrait_4x5", "square_1x1", "story_9x16"];

interface Props {
  template: TemplateDefinition;
  /** Sample listing fetched server-side — gives the canvas realistic photos
   *  and text while authoring. Null when the DB has no active listings. */
  sampleListing: PostBuilderListing | null;
}

export default function TemplateEditorClient({
  template,
  sampleListing,
}: Props) {
  const router = useRouter();

  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      {/* Shown only behind the overlay (e.g. briefly while Studio mounts, or
          if the overlay is closing). */}
      <div className="text-center text-sm text-neutral-500">
        <p>
          Opening{" "}
          <span className="font-medium text-neutral-800">{template.name}</span>{" "}
          in Studio…
        </p>
        <Link
          href={`/admin/templates/${template.id}`}
          className="mt-2 inline-block text-gold-700 hover:text-gold-800"
        >
          ← Back to template detail
        </Link>
      </div>

      <TemplateCanvasEditor
        template={template}
        format={OPEN_ORDER.find((f) => template.schema[f]) ?? FEED_FORMAT}
        sampleListing={sampleListing}
        open
        onClose={() => router.push(`/admin/templates/${template.id}`)}
      />
    </div>
  );
}
