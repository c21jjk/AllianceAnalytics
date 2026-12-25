import "server-only";

/**
 * Shared headless Chromium screenshot helper used by the template render
 * pipeline (render.ts) to convert template HTML into a PNG.
 *
 * Pulled out of render.ts so the @sparticuz/chromium-min Vercel quirks
 * (env-var detection, /tmp cache cleanup, Fluid Compute behavior) live in
 * ONE place. Bumping chromium versions or fixing cold-start issues happens
 * here, no copy-paste.
 *
 * Note: this whole module becomes deletable once we cut over to Polotno's
 * cloud render API in Phase 1 of the Polotno integration.
 */

// Hosted on Supabase Storage (same region as our Vercel functions) instead of
// GitHub releases — significantly faster cold starts than the GitHub releases
// CDN, and we control the lifecycle. Bucket `chromium-binaries` is public.
// IMPORTANT: filename is `chromium-v131.0.1-pack.tar` — NOT `.x64.tar`.
const CHROMIUM_PACK_URL =
  "https://rhkgowpjfpqbrdmgsccx.supabase.co/storage/v1/object/public/chromium-binaries/v131.0.1/chromium-v131.0.1-pack.tar";

/**
 * Screenshot HTML (or a fully-loaded URL) at exact dimensions using
 * headless Chromium.
 *
 * Two modes:
 *   • `html` — Caller passes a full HTML string; we `setContent` it.
 *     Used by the legacy primitive render path where the entire DOM is
 *     emitted server-side.
 *   • `url` — Caller passes a fully-qualified URL; we `page.goto` it,
 *     wait for the named `ready_attribute` to flip on the named selector,
 *     then screenshot. Used by the DB-template render path: a server-
 *     rendered Next.js route mounts a Fabric canvas client-side, then
 *     stamps the readiness attribute when drawing finishes.
 *
 * On Vercel the @sparticuz/chromium-min package is paired with a
 * publicly-hosted Chromium tarball — the binary downloads on cold start
 * and gets cached in /tmp.
 *
 * Locally we fall back to puppeteer-core's auto-detected system Chrome
 * via PUPPETEER_EXECUTABLE_PATH or the standard macOS path.
 */
export interface ScreenshotArgs {
  /** HTML mode — full HTML string for setContent. Mutually exclusive with `url`. */
  html?: string;
  /** URL mode — fully-qualified URL the headless browser navigates to.
   *  Page must signal readiness by setting `ready_attribute` to "ready" on
   *  a DOM element matching `ready_selector`. Mutually exclusive with `html`. */
  url?: string;
  /** Required when using `url` mode. Defaults to `canvas` if omitted. */
  ready_selector?: string;
  /** Required when using `url` mode. Defaults to `data-render-status` if omitted. */
  ready_attribute?: string;
  /** Required when using `url` mode. Defaults to 30_000ms. */
  ready_timeout_ms?: number;
  width: number;
  height: number;
  /** Optional tag prefixed onto log lines (defaults to "render"). */
  log_label?: string;
}

// ──────────────────────────────────────────────────────────────────────────
// Launch serializer (ETXTBSY guard)
// ──────────────────────────────────────────────────────────────────────────
// @sparticuz/chromium-min extracts the Chromium binary to /tmp/chromium on
// cold start, and puppeteer.launch() execs it. When several renders launch at
// once (multi-OH fans out up to RENDER_CONCURRENCY slides in parallel) they
// race on that single binary file and the exec fails with ETXTBSY ("text file
// busy"). We serialize ONLY the extract+spawn window so one launch finishes
// spawning before the next begins; page navigation + screenshotting still
// overlap across renders. A short settle delay after each launch lets the
// just-exec'd binary be fully released before the next launch reads it.
let launchChain: Promise<void> = Promise.resolve();
const LAUNCH_SETTLE_MS = 150;
async function serializeLaunch<T>(fn: () => Promise<T>): Promise<T> {
  const prior = launchChain;
  let release!: () => void;
  launchChain = new Promise<void>((r) => (release = r));
  await prior.catch(() => {});
  try {
    return await fn();
  } finally {
    setTimeout(release, LAUNCH_SETTLE_MS);
  }
}

export async function screenshotHtml(args: ScreenshotArgs): Promise<Buffer> {
  const t0 = Date.now();
  const label = args.log_label ?? "render";
  const stage = (s: string) => console.log(`[${label}] ${s}: +${Date.now() - t0}ms`);

  const isVercel = !!process.env.VERCEL;

  // ──────────────────────────────────────────────────────────────────
  // VERCEL FLUID COMPUTE FIX (three-part — all critical):
  //
  // @sparticuz/chromium-min decides whether to extract the al2023.tar.br
  // library tarball (containing libnss3.so + other Chromium shared libs)
  // based on process.env.AWS_EXECUTION_ENV. Vercel Fluid Compute does
  // NOT set AWS_EXECUTION_ENV in the format the library expects. We set
  // it ourselves before the dynamic import, also force LD_LIBRARY_PATH,
  // and detect/clean corrupted warm-instance caches.
  // ──────────────────────────────────────────────────────────────────
  if (isVercel) {
    if (!process.env.AWS_EXECUTION_ENV) {
      process.env.AWS_EXECUTION_ENV = "AWS_Lambda_nodejs20.x";
    }
    const libPath = "/tmp/al2023/lib";
    if (!process.env.LD_LIBRARY_PATH?.includes(libPath)) {
      process.env.LD_LIBRARY_PATH = process.env.LD_LIBRARY_PATH
        ? `${libPath}:${process.env.LD_LIBRARY_PATH}`
        : libPath;
    }
    process.env.FONTCONFIG_PATH ??= "/tmp/fonts";

    try {
      const fs = await import("node:fs");
      const hasBinary = fs.existsSync("/tmp/chromium");
      const hasLibs = fs.existsSync(`${libPath}/libnss3.so`);
      if (hasBinary && !hasLibs) {
        console.log(`[${label}] corrupted cache detected (binary but no libs); cleaning`);
        try { fs.unlinkSync("/tmp/chromium"); } catch {}
        try { fs.rmSync("/tmp/chromium-pack", { recursive: true, force: true }); } catch {}
        try { fs.rmSync("/tmp/al2023", { recursive: true, force: true }); } catch {}
      }
    } catch (e) {
      console.warn(`[${label}] cache check failed:`, (e as Error).message);
    }
  }
  stage("vercel env prepared");

  const puppeteer = (await import("puppeteer-core")).default;
  const chromium = (await import("@sparticuz/chromium-min")).default;
  stage("imports done");

  // Serialize the extract + spawn window across concurrent renders — this is
  // the exact section that races on /tmp/chromium and throws ETXTBSY under
  // parallel multi-OH generation. Everything after `browser` is per-instance
  // and safe to overlap.
  const browser = await serializeLaunch(async () => {
    const executablePath = isVercel
      ? await chromium.executablePath(CHROMIUM_PACK_URL)
      : process.env.PUPPETEER_EXECUTABLE_PATH ||
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    stage("executablePath resolved (binary + libs downloaded if cold)");

    const b = await puppeteer.launch({
      args: isVercel ? chromium.args : ["--no-sandbox", "--disable-setuid-sandbox"],
      defaultViewport: {
        width: args.width,
        height: args.height,
        deviceScaleFactor: 1,
      },
      executablePath,
      headless: true,
    });
    stage("browser launched");
    return b;
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({
      width: args.width,
      height: args.height,
      deviceScaleFactor: 1,
    });
    stage("page + viewport ready");

    if (typeof args.html === "string") {
      // HTML mode — used by legacy primitive renders. We set the page
      // content directly; no network round-trip.
      // 2026-09-04 — blank roundup hero fix. The old wait was
      // `domcontentloaded` + `document.fonts.ready`. When the Google Fonts
      // <link> stylesheet hadn't arrived yet at that moment, fonts.ready
      // resolved immediately (no @font-face registered), we snapped 150ms
      // later, and the screenshot captured the font "block" period: text
      // hidden, chips + dots drawn (gp d8d91cd2, Aug 29 PR roundup posted
      // with an empty hero). Same class of race the canvas path fixed on
      // 2026-05-28 with explicit fonts.load(). Now: wait for the network
      // to go idle so the stylesheet + .woff2 files are fetched, then
      // force-load every family the page declares and poll fonts.check()
      // until each confirms, before snapping.
      try {
        await page.setContent(args.html, {
          waitUntil: "load",
          timeout: 20_000,
        });
        // setContent no longer accepts networkidle0 (puppeteer 25), so the
        // same wait is its own call.
        await page.waitForNetworkIdle({
          idleTime: 500,
          concurrency: 0,
          timeout: 20_000,
        });
        stage("setContent done (network idle)");
      } catch (e) {
        // A stalled third-party request shouldn't kill the render; fall
        // through to the explicit font wait below, which is the real gate.
        console.warn(
          `[${label}] setContent wait timed out, continuing: ${(e as Error).message}`,
        );
      }
      try {
        const fontsConfirmed = await Promise.race([
          page.evaluate(async () => {
            const doc = document as Document;
            // Every family declared via @font-face on the page (Google
            // Fonts stylesheet included). Falls back to nothing if the
            // page has no custom fonts — then check() is trivially true.
            const families = new Set<string>();
            doc.fonts.forEach((ff) => families.add(ff.family.replace(/^"|"$/g, "")));
            const specs = Array.from(families).flatMap((f) => [
              `400 16px "${f}"`,
              `700 16px "${f}"`,
            ]);
            const deadline = Date.now() + 8_000;
            // eslint-disable-next-line no-constant-condition
            while (true) {
              await Promise.all(specs.map((s) => doc.fonts.load(s).catch(() => [])));
              await doc.fonts.ready;
              const ok = specs.every((s) => doc.fonts.check(s));
              if (ok) return true;
              if (Date.now() > deadline) return false;
              await new Promise((r) => setTimeout(r, 100));
            }
          }),
          new Promise<boolean>((_, rej) =>
            setTimeout(() => rej(new Error("font-timeout")), 10_000),
          ),
        ]);
        if (fontsConfirmed) {
          stage("fonts confirmed loaded");
        } else {
          console.warn(
            `[${label}] fonts not confirmed within 8s — snapping anyway (text may render in fallback)`,
          );
        }
      } catch (e) {
        console.warn(`[${label}] font wait skipped: ${(e as Error).message}`);
      }
      await new Promise((r) => setTimeout(r, 150));
    } else if (typeof args.url === "string") {
      // URL mode — used by DB-template renders. The Next.js route at
      // /render/template/<token> mounts a Fabric canvas client-side then
      // sets a DOM attribute when drawing finishes. We poll for that
      // attribute before snapping.
      const readySelector = args.ready_selector ?? "canvas";
      const readyAttribute = args.ready_attribute ?? "data-render-status";
      const readyTimeout = args.ready_timeout_ms ?? 30_000;

      // 2026-10-16 — one retry when the client refuses to draw because a
      // font never arrived (font-timeout). Cold Google Fonts fetches on a
      // fresh Chromium are the usual cause; a reload almost always lands
      // them. Any other error, or a second font-timeout, is a failed slide.
      for (let attempt = 0; ; attempt++) {
        await page.goto(args.url, {
          waitUntil: "networkidle2",
          timeout: 30_000,
        });
        stage(attempt === 0 ? "navigated" : "navigated (font retry)");

        // Wait for the canvas to signal it's done rendering. waitForFunction
        // polls the page's JS context until the predicate returns true.
        //
        // 2026-05-23 diagnostic improvement: predicate now also returns true
        // when status === "error" — that lets us read the error message off
        // `data-render-error` and surface it immediately instead of polling
        // for "ready" until the 30s timeout. Before this change, any
        // HeadlessRenderClient error (bad image URL, missing font, malformed
        // schema layer) produced a useless "30000ms exceeded" message.
        const settled = (await page.waitForFunction(
          (sel: string, attr: string, errAttr: string) => {
            const el = document.querySelector(sel);
            const status = el?.getAttribute(attr);
            if (status === "ready") return { kind: "ready" };
            if (status === "error") {
              return {
                kind: "error",
                message: el?.getAttribute(errAttr) ?? "(no error message)",
              };
            }
            return false;
          },
          { timeout: readyTimeout, polling: 100 },
          readySelector,
          readyAttribute,
          "data-render-error",
        )) as unknown as { jsonValue(): Promise<{ kind: "ready" } | { kind: "error"; message: string }> };
        const outcome = await settled.jsonValue();
        if (outcome.kind === "error") {
          if (attempt === 0 && outcome.message.startsWith("font-timeout")) {
            console.warn(`[${label}] ${outcome.message} — reloading once`);
            continue;
          }
          throw new Error(`headless render reported error: ${outcome.message}`);
        }
        stage("client signaled ready");
        break;
      }
      // Belt + suspenders: one more font tick before snapping. The client
      // already waited for fonts.ready before signaling, but a quick extra
      // tick covers any layout-after-paint edge cases.
      await new Promise((r) => setTimeout(r, 100));
    } else {
      throw new Error(
        "screenshotHtml requires either `html` or `url` (neither supplied)",
      );
    }

    const screenshot = await page.screenshot({
      type: "png",
      clip: { x: 0, y: 0, width: args.width, height: args.height },
      omitBackground: false,
    });
    stage("screenshot captured");
    return Buffer.from(screenshot);
  } finally {
    await browser.close();
    stage("browser closed");
  }
}
