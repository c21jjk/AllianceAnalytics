"use client";

/**
 * Placeholder insertion — Template Builder authoring helper.
 * ----------------------------------------------------------
 *
 * Builds Fabric objects for a bound-field placeholder that the author drops
 * onto the canvas while designing a template. Each object is stamped with:
 *   • the standard layer-data bag (layerId / layerKind / displayName), and
 *   • the placeholder `boundField` (via setLayerBoundField),
 * so the save path (reconstruct-schema) round-trips it as a real bound layer
 * that re-resolves against the live listing on every post.
 *
 * Text placeholders are a Textbox whose content is the field's friendly
 * label (the fallback shown when the bound value is empty). Image
 * placeholders are a dashed gold frame — a rounded Rect (a full-radius
 * "circle" for agent headshots) carrying layerKind="image" — because there's
 * no photo to show until a post is generated. The frame's box size + corner
 * radius are stamped so the saved ImageLayer keeps its shape.
 *
 * Authoring-only: the Placeholders panel that calls this is gated to Template
 * Builder (templateAuthoring mode). Larissa's post-building Studio never sees
 * it — she fills real data, she doesn't bind fields.
 */

import { Rect, Textbox, type FabricObject } from "fabric";

import { ALLIANCE_COLORS, ALLIANCE_FONTS } from "./templates/tokens";
import { setLayerData, setLayerBoundField } from "./fabric-factory";
import type { BoundField, ImageBoundField } from "./types";

export type PlaceholderKind = "text" | "image";

export interface PlaceholderField {
  field: BoundField;
  label: string;
  kind: PlaceholderKind;
}

export interface PlaceholderGroup {
  group: string;
  fields: readonly PlaceholderField[];
}

/**
 * Curated catalog of bound fields offered in the Placeholders panel, grouped
 * for scanability. Mirrors the TextBoundField / ImageBoundField unions in
 * types.ts — keep in sync when a new bound field is added there.
 */
export const PLACEHOLDER_GROUPS: readonly PlaceholderGroup[] = [
  {
    group: "Listing",
    fields: [
      { field: "status_label", label: "Status Label", kind: "text" },
      { field: "price", label: "Price", kind: "text" },
      { field: "close_price", label: "Sold Price", kind: "text" },
      { field: "address_line1", label: "Street Address", kind: "text" },
      { field: "city", label: "City", kind: "text" },
      { field: "beds_labeled", label: "Bedrooms", kind: "text" },
      { field: "baths_labeled", label: "Bathrooms", kind: "text" },
      { field: "square_feet", label: "Square Ft", kind: "text" },
      { field: "specs_line", label: "Beds, Baths, Sq Ft", kind: "text" },
      { field: "price_reduced_line", label: "Price Reduced From", kind: "text" },
      { field: "property_type", label: "Property Type", kind: "text" },
      { field: "mls_number", label: "MLS #", kind: "text" },
      { field: "tagline", label: "Tagline", kind: "text" },
    ],
  },
  {
    group: "Photos",
    fields: [
      { field: "hero_photo", label: "Hero Photo", kind: "image" },
      { field: "photo_2", label: "Photo 2", kind: "image" },
      { field: "photo_3", label: "Photo 3", kind: "image" },
      { field: "photo_4", label: "Photo 4", kind: "image" },
      { field: "photo_5", label: "Photo 5", kind: "image" },
    ],
  },
  {
    group: "Agent",
    fields: [
      { field: "agent_photo", label: "Agent Photo", kind: "image" },
      { field: "agent_name", label: "Agent Name", kind: "text" },
      // 2026-08-17 (John): Just Sold side-of-transaction label — resolves to
      // "Listing Agent" / "Buyers Agent" / "Dual Agent" per alliance_role.
      { field: "agent_role_label", label: "Agent Role", kind: "text" },
      { field: "agent_title", label: "Agent Title", kind: "text" },
      { field: "agent_phone", label: "Agent Phone", kind: "text" },
      { field: "agent_email", label: "Agent Email", kind: "text" },
    ],
  },
  {
    group: "Open House",
    fields: [
      { field: "open_house_date", label: "Open House Date", kind: "text" },
      { field: "open_house_time", label: "Open House Time", kind: "text" },
      { field: "hosting_agent_photo", label: "Hosting Agent Photo", kind: "image" },
      { field: "hosting_agent_name", label: "Hosting Agent Name", kind: "text" },
      { field: "hosting_agent_phone", label: "Hosting Agent Phone", kind: "text" },
    ],
  },
  {
    group: "Office & Brand",
    fields: [
      { field: "office_name", label: "Office Name", kind: "text" },
      { field: "office_logo", label: "Office Logo", kind: "image" },
      { field: "brokerage_logo", label: "Brokerage Logo", kind: "image" },
    ],
  },
];

/**
 * Which agent-family bound fields a template of each category may legitimately
 * use. Mirrors ALLOWED_AGENT_FIELDS_BY_CATEGORY in ai/hard-rule-checker.ts —
 * the AI-design validator has enforced this since the 2026-08-04 rule change,
 * but the human authoring panel offered every field to every template, so a
 * hand-built template could pick a field the renderer would never fill.
 *
 * 2026-08-06 (John) — that is exactly what happened. Open House Templates 2
 * and 3 got `agent_photo` / `agent_phone` placeholders dropped on them from
 * this panel. On an OH card the person being attributed is the HOST, which the
 * render pipeline resolves into the `hosting_agent_*` fields; the generic
 * fields had no data behind them, so both layers rendered blank on the
 * published image. Filtering the menu removes the choice rather than relying
 * on the author remembering which of two similarly-named fields is live.
 *
 *   open_house    → hosting_agent_* only (the host is the subject)
 *   just_sold     → agent_name + agent_photo (per the 8/04 rule; phone,
 *                   email and title were deliberately not granted)
 *   everything else → no agent fields at all
 */
const AGENT_FIELDS_BY_CATEGORY: Record<string, ReadonlySet<BoundField>> = {
  open_house: new Set<BoundField>([
    "hosting_agent_photo",
    "hosting_agent_name",
    "hosting_agent_phone",
  ]),
  // 2026-08-17: agent_role_label joins the 8/04 pair — the side-of-
  // transaction label renders on every Just Sold post, so authors may
  // place it. Phone, email and title remain deliberately not granted.
  just_sold: new Set<BoundField>([
    "agent_photo",
    "agent_name",
    "agent_role_label",
  ]),
};

/** True for any bound field in the agent family (generic or hosting). */
function isAgentField(field: BoundField): boolean {
  return field.startsWith("agent_") || field.startsWith("hosting_agent_");
}

/**
 * The placeholder catalog narrowed to what `category` is allowed to bind.
 *
 * Non-agent fields (Listing, Photos, Office & Brand, the open-house date/time
 * pair) pass through untouched — the restriction is specifically about agent
 * attribution, which is the only family with two near-identical spellings and
 * a category-dependent answer. Groups left empty by the filter are dropped so
 * the panel doesn't show a bare heading.
 *
 * An unknown category falls back to "no agent fields", matching the
 * hard-rule-checker's default-deny posture.
 */
export function placeholderGroupsFor(
  category: string | null | undefined,
): readonly PlaceholderGroup[] {
  const allowed = category ? AGENT_FIELDS_BY_CATEGORY[category] : undefined;
  return PLACEHOLDER_GROUPS.map((group) => ({
    ...group,
    fields: group.fields.filter(
      (f) => !isAgentField(f.field) || (allowed?.has(f.field) ?? false),
    ),
  })).filter((group) => group.fields.length > 0);
}

/** Separator glyphs offered in the Placeholders panel. */
export type SeparatorChar = "—" | "|";

const SEPARATOR_NAMES: Record<SeparatorChar, string> = {
  "—": "Em Dash",
  "|": "Vertical Bar",
};

/**
 * Build a literal separator text layer (em-dash "—" or pipe "|") used to
 * divide inline stats like Bedrooms / Bathrooms / Square Ft (e.g. "4 Bedrooms
 * — 3 Bathrooms — 2,144 Sq Ft" or "4 Bedrooms | 3 Bathrooms | 2,144 Sq Ft").
 * It is NOT a bound placeholder — it carries no boundField, so it round-trips
 * as a plain TextLayer and renders verbatim on every post.
 */
export function buildSeparatorObject(
  canvasWidth: number,
  canvasHeight: number,
  char: SeparatorChar = "—",
): FabricObject {
  const tb = new Textbox(char, {
    left: canvasWidth / 2,
    top: canvasHeight / 2,
    originX: "center",
    originY: "center",
    fontFamily: ALLIANCE_FONTS.bodySans,
    fontSize: 48,
    fontWeight: 600,
    fill: ALLIANCE_COLORS.ink900,
    textAlign: "center",
    editable: true,
    selectable: true,
    evented: true,
    cornerStyle: "circle",
    cornerSize: 10,
    transparentCorners: false,
    borderColor: ALLIANCE_COLORS.gold500,
    cornerColor: ALLIANCE_COLORS.gold500,
    padding: 2,
  });
  setLayerData(tb, {
    layerId: makeId("sep"),
    layerKind: "text",
    displayName: SEPARATOR_NAMES[char],
  });
  return tb;
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

const CIRCULAR_IMAGE_FIELDS = new Set<ImageBoundField>([
  "agent_photo",
  "hosting_agent_photo",
]);

/**
 * Build (but do not add) the Fabric object for a placeholder. The caller adds
 * it to the canvas, selects it, bumps layer version, and records history —
 * mirroring the brand-asset drop flow.
 */
export function buildPlaceholderObject(
  field: PlaceholderField,
  canvasWidth: number,
  canvasHeight: number,
): FabricObject {
  const cx = canvasWidth / 2;
  const cy = canvasHeight / 2;

  if (field.kind === "text") {
    const tb = new Textbox(field.label, {
      left: cx,
      top: cy,
      width: Math.min(560, canvasWidth - 160),
      originX: "center",
      originY: "center",
      fontFamily: ALLIANCE_FONTS.bodySans,
      fontSize: 48,
      fontWeight: 600,
      fill: ALLIANCE_COLORS.ink900,
      textAlign: "center",
      editable: true,
      selectable: true,
      evented: true,
      cornerStyle: "circle",
      cornerSize: 10,
      transparentCorners: false,
      borderColor: ALLIANCE_COLORS.gold500,
      cornerColor: ALLIANCE_COLORS.gold500,
      padding: 2,
    });
    setLayerData(tb, {
      layerId: makeId("ph_text"),
      layerKind: "text",
      displayName: field.label,
    });
    setLayerBoundField(tb, field.field);
    return tb;
  }

  // Image placeholder — a dashed gold frame. Agent / hosting-agent headshots
  // use a full-radius circle (the C21 convention); everything else a
  // rounded rectangle.
  const isCircle = CIRCULAR_IMAGE_FIELDS.has(field.field as ImageBoundField);
  const size = isCircle
    ? Math.min(360, canvasWidth * 0.35)
    : Math.min(560, canvasWidth * 0.6);
  const radius = isCircle ? size / 2 : 18;

  const rect = new Rect({
    left: cx,
    top: cy,
    width: size,
    height: size,
    originX: "center",
    originY: "center",
    fill: "rgba(201,168,76,0.12)",
    stroke: ALLIANCE_COLORS.gold500,
    strokeWidth: 3,
    strokeDashArray: [10, 8],
    rx: radius,
    ry: radius,
    selectable: true,
    evented: true,
    cornerStyle: "circle",
    cornerSize: 10,
    transparentCorners: false,
    borderColor: ALLIANCE_COLORS.gold500,
    cornerColor: ALLIANCE_COLORS.gold500,
  });
  setLayerData(rect, {
    layerId: makeId("ph_img"),
    // why: layerKind MUST be "image" so reconstruct-schema saves it as an
    // ImageLayer (not a shape) that the render pipeline hydrates from the
    // bound photo. It's authored as a Rect only because there's no image to
    // show yet.
    layerKind: "image",
    displayName: field.label,
    targetBoxWidth: size,
    targetBoxHeight: size,
    cornerRadius: radius,
    objectFit: "cover",
  });
  setLayerBoundField(rect, field.field, false);
  return rect;
}
