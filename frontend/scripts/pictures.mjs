// Retakes the two pictures of the site from the built app: the README's and the link preview. After a visible change:
//   npm run build && node scripts/pictures.mjs && npm run build     (the second build ships the new link preview)
import { spawn } from "node:child_process";
import { chromium } from "@playwright/test";

const PORT = 8797;
const site = `http://127.0.0.1:${PORT}`;
const root = new URL("../../", import.meta.url);
const file = (path) => decodeURIComponent(new URL(path, root).pathname).replace(/^\/([A-Za-z]:)/, "$1");

const server = spawn("python", ["-m", "fusion_first.cli", "serve", "--no-open", "--port", `${PORT}`, "--dist", "frontend/dist"], {
  cwd: file("."),
  env: { ...process.env, FUSION_OFFLINE: "1" },
  stdio: "ignore",
});

async function home(browser, options) {
  for (let tries = 0; ; tries += 1) {
    const up = await fetch(`${site}/api/health`).then((r) => r.ok, () => false);
    if (up) break;
    if (tries === 60) throw new Error(`fusion serve did not start on port ${PORT}`);
    await new Promise((wait) => setTimeout(wait, 500));
  }
  const page = await browser.newPage(options);
  await page.goto(site, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  return page;
}

const browser = await chromium.launch();
try {
  const overview = await home(browser, { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: "dark" });
  await overview.screenshot({ path: file("docs/img/overview-dark.png") });

  // The header's own logo and name, enlarged as one: set larger, the name would switch to Newsreader's display cut.
  const card = await home(browser, { viewport: { width: 1200, height: 630 }, colorScheme: "light" });
  await card.evaluate(() => {
    const brand = document.querySelector("header a[href='/']");
    const title = document.querySelector("h1").textContent;
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;z-index:99;display:grid;place-content:center;justify-items:center;background:var(--bg)";
    const scale = 5;
    const lockup = document.createElement("div");
    lockup.style.cssText = `transform:scale(${scale});transform-origin:bottom`;
    lockup.append(brand);
    const line = document.createElement("p");
    line.style.cssText = "margin:44px 0 0;font-size:34px;line-height:1.3;color:var(--muted)";
    line.textContent = title;
    box.append(lockup, line);
    document.body.append(box);
    lockup.style.marginTop = `${(scale - 1) * lockup.offsetHeight}px`; // room for the enlarged logo, so the whole is centred
  });
  await card.screenshot({ path: file("frontend/public/og-image.png") });
} finally {
  await browser.close();
  server.kill();
}
