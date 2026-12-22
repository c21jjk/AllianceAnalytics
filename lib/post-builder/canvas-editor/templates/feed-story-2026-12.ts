/**
 * The December 2026 template set (approved by John 2026-12-22).
 *
 * Five single-listing feed designs at 4:5, plus three 9:16 designs. The same
 * schemas are seeded into `template_definitions`, which is what the picker and
 * the renders use. These in-code copies are the fallback behind that library.
 *
 * Rules every design follows (Larissa's 2026-05-24 recipes):
 *   - Street and city only. Never state or zip.
 *   - No agent on Just Listed. Host name, cell and photo on every Open House.
 *   - The C21 ALLIANCE logo always sits on a solid ground, never on the photo.
 *   - Stories keep text clear of the top 250px and bottom 340px.
 */
import type {
  CanvasLayer,
  CanvasTemplateSchema,
  GradientFill,
  ImageBoundField,
  PostFormat,
  PostType,
  TextBoundField,
  TextLayer,
} from "../types";
import { PLATFORM_DIMENSIONS } from "../types";
import { C21_ALLIANCE_GREY_LOGO, C21_ALLIANCE_WHITE_LOGO } from "./brand-logos";
import { ALLIANCE_FONTS } from "./tokens";

const INK = "#252526";
const WHITE = "#FFFFFF";
const GOLD = "#C9A84C";
const MUTED_ON_DARK = "#D6D6D8";
const MUTED_ON_LIGHT = "#5A5A5C";

const BODY = ALLIANCE_FONTS.barlow;
const SERIF = ALLIANCE_FONTS.dmSerifDisplay;
const SCRIPT = ALLIANCE_FONTS.allura;

type Draft = CanvasLayer extends infer L
  ? L extends CanvasLayer
    ? Omit<L, "z">
    : never
  : never;

const BASE = { angle: 0, opacity: 1, visible: true, locked: false } as const;

function photo(
  id: string,
  name: string,
  box: [number, number, number, number],
  boundField: ImageBoundField,
  cornerRadius = 0,
): Draft {
  const [left, top, width, height] = box;
  return {
    ...BASE,
    kind: "image",
    id,
    name,
    left,
    top,
    width,
    height,
    src: null,
    boundField,
    objectFit: "cover",
    crossOrigin: "anonymous",
    cornerRadius,
    borderColor: "",
    borderWidth: 0,
    focalX: 0.5,
    focalY: 0.45,
    hideIfEmpty: false,
  };
}

/**
 * The logo files are 4800x768 with the lettering inset. `x`, `y` and `w`
 * place the LETTERING, so designs line up on what people see.
 */
function logo(id: string, tone: "white" | "grey", x: number, y: number, w: number): Draft {
  const width = (w * 4800) / 3460;
  const height = width * 0.16;
  return {
    ...BASE,
    kind: "image",
    id,
    name: "C21 ALLIANCE logo",
    left: Math.round(x - (width * 664) / 4800),
    top: Math.round(y - (height * (tone === "white" ? 239 : 220)) / 768),
    width: Math.round(width),
    height: Math.round(height),
    src: tone === "white" ? C21_ALLIANCE_WHITE_LOGO : C21_ALLIANCE_GREY_LOGO,
    objectFit: "contain",
    crossOrigin: "anonymous",
    cornerRadius: 0,
    borderColor: "",
    borderWidth: 0,
  };
}

function rect(
  id: string,
  name: string,
  box: [number, number, number, number],
  fill: string | GradientFill,
  stroke = "",
  strokeWidth = 0,
): Draft {
  const [left, top, width, height] = box;
  return {
    ...BASE,
    kind: "shape",
    shapeType: "rect",
    id,
    name,
    left,
    top,
    width,
    height,
    fill,
    stroke,
    strokeWidth,
    cornerRadius: 0,
    strokeDashArray: [],
  };
}

/** Photo-to-ink fade that sits under a headline. */
function fade(id: string, top: number, height: number, to: string): Draft {
  return rect(id, "Fade", [0, top, 1080, height], {
    kind: "linear",
    angleDeg: 90,
    stops: [
      { offset: 0, color: "#25252600" },
      { offset: 1, color: to },
    ],
  });
}

interface TextOpts {
  bind?: TextBoundField;
  font?: string;
  weight?: TextLayer["fontWeight"];
  fill?: string;
  align?: TextLayer["textAlign"];
  spacing?: number;
}

/** One line of text. Long live data shrinks to stay on it. */
function text(
  id: string,
  name: string,
  value: string,
  at: [number, number, number],
  size: number,
  o: TextOpts = {},
): Draft {
  const [left, top, width] = at;
  return {
    ...BASE,
    kind: "text",
    id,
    name,
    left,
    top,
    width,
    height: Math.round(size * 1.13),
    text: value,
    ...(o.bind ? { boundField: o.bind } : {}),
    fontFamily: o.font ?? BODY,
    fontSize: size,
    fontWeight: o.weight ?? 400,
    fontStyle: "normal",
    fill: o.fill ?? INK,
    textAlign: o.align ?? "left",
    lineHeight: 1,
    charSpacing: o.spacing ?? 0,
    underline: false,
    linethrough: false,
    editable: true,
  };
}

function design(
  category: PostType,
  format: PostFormat,
  name: string,
  description: string,
  backgroundColor: string,
  layers: Draft[],
): CanvasTemplateSchema {
  return {
    id: `${category}_${format}_2026_12`,
    name,
    description,
    category,
    variant: "v1",
    format,
    ...PLATFORM_DIMENSIONS[format],
    backgroundColor,
    layers: layers.map((layer, z) => ({ ...layer, z }) as CanvasLayer),
    updatedAt: "2026-12-22T00:00:00.000Z",
    schemaVersion: 1,
  };
}

const street = (id: string, at: [number, number, number], size: number, o: TextOpts = {}) =>
  text(id, "Street address", "{address_line1}", at, size, {
    bind: "address_line1",
    weight: 600,
    ...o,
  });
const town = (id: string, at: [number, number, number], size: number, o: TextOpts = {}) =>
  text(id, "City", "{city}", at, size, { bind: "city", ...o });

/** Host photo, name and cell. Required on every Open House design. */
function host(left: number, top: number, d: number, width: number): Draft[] {
  const x = left + d + 24;
  return [
    photo("host_photo", "Hosting agent photo", [left, top, d, d], "hosting_agent_photo", d / 2),
    text("host_label", "Hosted by", "Hosted by", [x, top + 8, width], 28, {
      fill: MUTED_ON_LIGHT,
    }),
    text("host_name", "Hosting agent name", "{hosting_agent_name}", [x, top + 42, width], 38, {
      bind: "hosting_agent_name",
      weight: 600,
    }),
    text("host_phone", "Hosting agent phone", "", [x, top + 90, width], 32, {
      bind: "hosting_agent_phone",
    }),
  ];
}

const openHouseTitle = (top: number): Draft[] => [
  text("open", "Open (script)", "Open", [66, top - 56, 680], 330, { font: SCRIPT }),
  text("house", "HOUSE", "HOUSE", [704, top + 164, 340], 96, { weight: 600, spacing: 40 }),
];

export function buildDecember2026Templates(): CanvasTemplateSchema[] {
  return [
    // ----- 4:5 feed -----
    design("just_listed", "portrait_4x5", "Just Listed", "Large photo, script headline, dark band.", INK, [
      photo("hero", "Hero photo", [0, 0, 1080, 1080], "hero_photo"),
      fade("fade", 700, 381, "#252526FF"),
      text("title", "Headline", "Just Listed", [50, 826, 1010], 236, { font: SCRIPT, fill: WHITE }),
      street("street", [64, 1130, 590], 54, { fill: WHITE }),
      town("town", [64, 1198, 590], 36, { fill: MUTED_ON_DARK }),
      text("specs", "Beds, baths, sq ft", "{specs_line}", [64, 1247, 590], 32, {
        bind: "specs_line",
        fill: MUTED_ON_DARK,
      }),
      text("price", "Price", "{price}", [666, 1165, 350], 62, {
        bind: "price",
        weight: 700,
        fill: WHITE,
        align: "right",
      }),
      logo("logo", "white", 686, 1252, 330),
    ]),
    design("just_sold", "portrait_4x5", "Just Sold", "Full photo, white frame, large Sold.", INK, [
      photo("hero", "Hero photo", [0, 0, 1080, 1350], "hero_photo"),
      fade("fade", 650, 700, "#252526EB"),
      rect("frame", "Frame", [40, 40, 994, 1264], "", WHITE, 6),
      rect("plate", "Logo plate", [314, 0, 452, 96], INK),
      logo("logo", "white", 350, 30, 380),
      text("title", "Headline", "Sold", [90, 742, 900], 300, { font: SERIF, fill: WHITE, align: "center" }),
      text("price", "Sold price", "{close_price}", [90, 1034, 900], 84, {
        bind: "close_price",
        font: SERIF,
        fill: WHITE,
        align: "center",
      }),
      street("street", [90, 1148, 900], 46, { fill: WHITE, align: "center" }),
      town("town", [90, 1206, 900], 36, { fill: "#E4E4E6", align: "center" }),
    ]),
    design("open_house", "portrait_4x5", "Open House", "White ground, script Open, rounded photo, host.", WHITE, [
      photo("hero", "Hero photo", [70, 470, 940, 620], "hero_photo", 36),
      text("date", "Open House date", "{open_house_date}", [70, 64, 600], 50, {
        bind: "open_house_date",
        weight: 600,
      }),
      text("time", "Open House time", "{open_house_time}", [70, 124, 600], 44, {
        bind: "open_house_time",
        fill: MUTED_ON_LIGHT,
      }),
      logo("logo", "grey", 700, 80, 310),
      ...openHouseTitle(182),
      street("street", [70, 1132, 420], 50),
      town("town", [70, 1194, 420], 36, { fill: MUTED_ON_LIGHT }),
      text("price", "Price", "{price}", [70, 1246, 420], 42, { bind: "price", weight: 600 }),
      ...host(514, 1140, 140, 336),
    ]),
    design("under_contract", "portrait_4x5", "Under Contract", "Photo, dark headline bar, white panel.", WHITE, [
      photo("hero", "Hero photo", [0, 0, 1080, 890], "hero_photo"),
      rect("bar", "Headline bar", [60, 800, 960, 180], INK),
      text("title", "Headline", "Under Contract", [70, 816, 940], 124, {
        font: SERIF,
        fill: WHITE,
        align: "center",
      }),
      street("street", [64, 1098, 580], 58),
      town("town", [64, 1172, 580], 38, { fill: MUTED_ON_LIGHT }),
      text("listed_at", "Listed at", "Listed at", [64, 1226, 170], 38, { fill: MUTED_ON_LIGHT }),
      text("price", "Price", "{price}", [222, 1226, 400], 38, { bind: "price", fill: MUTED_ON_LIGHT }),
      logo("logo", "grey", 666, 1236, 350),
    ]),
    design("price_reduction", "portrait_4x5", "Price Reduced", "Photo over dark panel, new price in gold.", INK, [
      photo("hero", "Hero photo", [0, 0, 1080, 800], "hero_photo"),
      text("was", "Previous price", "{price_reduced_line}", [64, 862, 950], 48, {
        bind: "price_reduced_line",
        weight: 500,
        fill: WHITE,
      }),
      text("price", "New price", "{price}", [58, 916, 970], 212, { bind: "price", font: SERIF, fill: GOLD }),
      street("street", [64, 1190, 580], 44, { fill: WHITE }),
      town("town", [64, 1246, 580], 34, { fill: MUTED_ON_DARK }),
      logo("logo", "white", 686, 1250, 330),
    ]),

    // ----- 9:16 stories (also the opening frame of automatic Reels) -----
    design("just_listed", "story_9x16", "Just Listed", "Large photo, script headline, dark band.", INK, [
      photo("hero", "Hero photo", [0, 0, 1080, 1140], "hero_photo"),
      fade("fade", 740, 401, "#252526FF"),
      text("title", "Headline", "Just Listed", [50, 964, 1020], 246, { font: SCRIPT, fill: WHITE }),
      text("price", "Price", "{price}", [64, 1262, 950], 92, { bind: "price", weight: 700, fill: WHITE }),
      street("street", [64, 1378, 950], 50, { fill: WHITE }),
      town("town", [64, 1438, 950], 42, { fill: "#E4E4E6" }),
      text("specs", "Beds, baths, sq ft", "{specs_line}", [64, 1490, 950], 42, {
        bind: "specs_line",
        fill: "#E4E4E6",
      }),
      logo("logo", "white", 64, 1552, 400),
    ]),
    design("just_sold", "story_9x16", "Just Sold", "Full photo, white frame, large Sold.", INK, [
      photo("hero", "Hero photo", [0, 0, 1080, 1920], "hero_photo"),
      fade("fade", 860, 1060, "#252526F2"),
      rect("frame", "Frame", [44, 44, 986, 1826], "", WHITE, 6),
      rect("plate", "Logo plate", [314, 262, 452, 96], INK),
      logo("logo", "white", 350, 292, 380),
      text("title", "Headline", "Sold", [90, 968, 900], 360, { font: SERIF, fill: WHITE, align: "center" }),
      text("price", "Sold price", "{close_price}", [90, 1318, 900], 104, {
        bind: "close_price",
        font: SERIF,
        fill: WHITE,
        align: "center",
      }),
      street("street", [90, 1452, 900], 52, { fill: WHITE, align: "center" }),
      town("town", [90, 1516, 900], 42, { fill: "#E4E4E6", align: "center" }),
    ]),
    design("open_house", "story_9x16", "Open House", "White ground, script Open, rounded photo, host.", WHITE, [
      logo("logo", "grey", 330, 264, 420),
      photo("hero", "Hero photo", [70, 620, 940, 540], "hero_photo", 36),
      ...openHouseTitle(330),
      text("date", "Open House date", "{open_house_date}", [70, 1190, 940], 62, {
        bind: "open_house_date",
        weight: 600,
      }),
      text("time", "Open House time", "{open_house_time}", [70, 1262, 940], 52, {
        bind: "open_house_time",
        fill: MUTED_ON_LIGHT,
      }),
      street("street", [70, 1334, 940], 46),
      town("town", [70, 1388, 940], 38, { fill: MUTED_ON_LIGHT }),
      ...host(70, 1446, 130, 700),
    ]),
  ];
}
