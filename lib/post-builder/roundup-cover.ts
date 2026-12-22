/**
 * Photo cover for multi-property posts, 4:5 (approved by John 2026-12-22).
 *
 * Replaces the text-only list as slide 1. Open houses get the white design
 * with the script "Open"; the other kinds get photos over a dark band. One to
 * three homes fill the photo area; four or more show a 2x2 grid.
 */
import { fixAllCaps } from "./address-case";
import { C21_ALLIANCE_GREY_LOGO, C21_ALLIANCE_WHITE_LOGO } from "./canvas-editor/templates/brand-logos";
import { escapeHtml } from "./listing-html-utils";
import type { MultiOHEventInput, MultiOHEventProperty, RoundupType } from "./types";

const W = 1080;
const H = 1350;
const GAP = 12;
const HALF = (W - GAP) / 2;

type Box = [left: number, top: number, width: number, height: number];

const TITLES: Record<Exclude<RoundupType, "open_house">, string> = {
  just_listed: "Just Listed",
  just_sold: "Just Sold",
  under_contract: "Under Contract",
  price_reduction: "New Prices",
};

function countLine(kind: RoundupType, n: number): string {
  const homes = n === 1 ? "home" : "homes";
  if (kind === "open_house" && n === 1) return "";
  switch (kind) {
    case "just_listed":
      return `${n} new ${n === 1 ? "listing" : "listings"}`;
    case "just_sold":
      return `${n} ${homes} sold`;
    case "price_reduction":
      return `${n} ${homes} with a new price`;
    default:
      return `${n} ${homes}`;
  }
}

/** "Saturday, January 9", "Saturday and Sunday", or "" when nothing is dated. */
export function openHouseDays(properties: readonly MultiOHEventProperty[]): string {
  const tz = "America/New_York";
  const days = new Map<string, Date>();
  for (const p of properties) {
    const starts = p.oh_sessions?.length ? p.oh_sessions.map((s) => s.start_at) : [p.oh_start_at];
    for (const iso of starts) {
      const d = iso ? new Date(iso) : null;
      if (!d || Number.isNaN(d.getTime())) continue;
      const key = d.toLocaleDateString("en-CA", { timeZone: tz });
      if (!days.has(key)) days.set(key, d);
    }
  }
  const dates = [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, d]) => d);
  if (dates.length === 0) return "";
  if (dates.length === 1) {
    return dates[0].toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      timeZone: tz,
    });
  }
  const names = dates.map((d) => d.toLocaleDateString("en-US", { weekday: "long", timeZone: tz }));
  const spanDays = (dates[dates.length - 1].getTime() - dates[0].getTime()) / 86_400_000;
  if (names.length > 3 || spanDays > 6) return "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function boxesFor(n: number, height: number): Box[] {
  if (n === 1) return [[0, 0, W, height]];
  const top = Math.round((height - GAP) * (n === 3 ? 0.61 : 0.5));
  const low = height - GAP - top;
  if (n === 2) return [[0, 0, W, top], [0, top + GAP, W, low]];
  if (n === 3) return [[0, 0, W, top], [0, top + GAP, HALF, low], [HALF + GAP, top + GAP, HALF, low]];
  return [
    [0, 0, HALF, top],
    [HALF + GAP, 0, HALF, top],
    [0, top + GAP, HALF, low],
    [HALF + GAP, top + GAP, HALF, low],
  ];
}

const at = ([left, top, width, height]: Box): string =>
  `left:${left}px;top:${top}px;width:${width}px;height:${height}px`;

function tile(p: MultiOHEventProperty, box: Box, tag: string): string {
  const src = p.hero_image_url?.trim();
  return `<div class="tile" style="${at(box)}">${
    src ? `<img src="${escapeHtml(src)}" alt="" />` : ""
  }${tag}</div>`;
}

function priceOf(kind: RoundupType, p: MultiOHEventProperty): string {
  // Just Sold never falls back to the asking price (John, 2026-10-09).
  const n =
    kind === "just_sold"
      ? p.price_new
      : kind === "price_reduction"
        ? (p.price_new ?? p.list_price)
        : p.list_price;
  return typeof n === "number" && n > 0 ? `$${Math.round(n).toLocaleString("en-US")}` : "";
}

function page(title: string, css: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Allura&family=Barlow:wght@400;600;700&family=DM+Serif+Display&display=swap" rel="stylesheet" />
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{position:relative;width:${W}px;height:${H}px;overflow:hidden;font-family:Barlow,Arial,sans-serif}
.tile{position:absolute;overflow:hidden;background:#d6d6d8}
.tile img{width:100%;height:100%;object-fit:cover;object-position:50% 45%;display:block}
.abs{position:absolute;white-space:nowrap;line-height:1}
${css}
</style>
</head>
<body>${body}</body>
</html>`;
}

/** Places the logo by its lettering; the file has wide empty margins. */
function logo(url: string, x: number, y: number, w: number): string {
  const width = (w * 4800) / 3460;
  const inkTop = url === C21_ALLIANCE_WHITE_LOGO ? 239 : 220;
  return `<img class="abs" alt="C21 Alliance" src="${url}" style="left:${Math.round(
    x - (width * 664) / 4800,
  )}px;top:${Math.round(y - (width * inkTop) / 4800)}px;width:${Math.round(width)}px" />`;
}

export function emitRoundupCover(input: MultiOHEventInput): string {
  const kind: RoundupType = input.roundup_type ?? "open_house";
  // Homes with a photo lead, so a missing photo never leaves a grey tile
  // while another home could fill it.
  const homes = [
    ...input.properties.filter((p) => p.hero_image_url),
    ...input.properties.filter((p) => !p.hero_image_url),
  ];
  const n = homes.length;
  const shown = homes.slice(0, n >= 4 ? 4 : n);

  if (kind === "open_house") {
    const line = [openHouseDays(homes), countLine(kind, n)].filter(Boolean).join(", ");
    const row = 470;
    const band = 880;
    const boxes: Box[] =
      n >= 4
        ? [[0, 0, HALF, row], [HALF + GAP, 0, HALF, row], [0, band, HALF, row], [HALF + GAP, band, HALF, row]]
        : n === 3
          ? [[0, 0, W, row], [0, band, HALF, row], [HALF + GAP, band, HALF, row]]
          : n === 2
            ? [[0, 0, W, row], [0, band, W, row]]
            : [[0, band - 410, W, 880]];
    const lift = n === 1 ? -390 : 0;
    return page(
      "Open Houses",
      "body{background:#fff;color:#252526}",
      shown.map((p, i) => tile(p, boxes[i], "")).join("") +
        `<div class="abs" style="left:90px;top:${470 + lift}px;font:400 330px/0.9 Allura,cursive">Open</div>` +
        `<div class="abs" style="left:730px;top:${598 + lift}px;font-size:76px;font-weight:600;letter-spacing:3px">${
          n === 1 ? "HOUSE" : "HOUSES"
        }</div>` +
        `<div class="abs" style="left:90px;top:${n === 1 ? 408 : 786}px;font-size:${
          line.length > 34 ? 34 : 42
        }px;font-weight:600">${escapeHtml(line)}</div>` +
        logo(C21_ALLIANCE_GREY_LOGO, 690, n === 1 ? 416 : 794, 300),
    );
  }

  const boxes = boxesFor(shown.length, 1040);
  const script = kind === "just_listed";
  const title = kind === "price_reduction" && n === 1 ? "New Price" : TITLES[kind];
  const tiles = shown.map((p, i) => {
    const price = priceOf(kind, p);
    const city = fixAllCaps((p.city ?? "").trim());
    const tag =
      price || city
        ? `<div class="tag">${price ? `<b>${price}</b>` : ""}${city ? `<span>${escapeHtml(city)}</span>` : ""}</div>`
        : "";
    return tile(p, boxes[i], tag);
  });
  return page(
    title,
    `body{background:#252526;color:#fff}
.tag{position:absolute;left:0;bottom:0;background:#252526;padding:14px 22px;display:flex;flex-direction:column;gap:4px;line-height:1.1}
.tag b{font-size:40px;font-weight:700}.tag span{font-size:28px;color:#d6d6d8}`,
    tiles.join("") +
      `<div class="abs" style="left:${script ? 54 : 60}px;top:${script ? 1070 : 1078}px;font:400 ${
        script ? "210px/1 Allura,cursive" : `${kind === "under_contract" ? 140 : 170}px/1 'DM Serif Display',serif`
      }">${title}</div>` +
      `<div class="abs" style="left:64px;top:1272px;font-size:38px;color:#d6d6d8">${escapeHtml(
        countLine(kind, n),
      )}</div>` +
      logo(C21_ALLIANCE_WHITE_LOGO, 696, 1276, 320),
  );
}
