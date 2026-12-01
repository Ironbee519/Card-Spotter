import puppeteer from "puppeteer-core";

const url = process.argv[2] ?? "http://127.0.0.1:43124/";
const out = process.argv[3] ?? "/tmp/scan.png";
const expect = (process.argv[4] ?? "flop").toLowerCase();

const browser = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: [
    "--no-sandbox",
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-video-capture=${process.env.FAKE_VIDEO}`,
  ],
});
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
page.on("pageerror", (error) => console.log("PAGE", error.message));
page.on("console", (msg) => {
  if (msg.type() === "error") console.log("ERR", msg.text().slice(0, 240));
});
await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
await page.waitForSelector('[data-tab="combos"]', { timeout: 120000 });
await page.click('[data-tab="combos"]');

const wanted = expect === "river" ? 7 : 5;
await page.waitForFunction(
  (need) => {
    const slots = ["h0", "h1", "b0", "b1", "b2", "b3", "b4"].map((id) => document.querySelector(`[data-slot="${id}"]`)?.textContent?.trim() ?? "");
    const filled = slots.filter((text) => text && text !== "Card" && text !== "Flop" && text !== "Turn" && text !== "River");
    return filled.length >= need;
  },
  { timeout: 45000 },
  wanted,
);
await new Promise((resolve) => setTimeout(resolve, 900));
const slots = await page.$$eval("[data-slot]", (nodes) => nodes.map((node) => `${node.getAttribute("data-slot")}:${node.textContent?.trim()}`));
console.log(expect, slots.join(" "));
const line = await page.$eval(".combos-line", (el) => el.textContent?.replace(/\s+/g, " ").trim() ?? "").catch(() => "");
console.log("line", line.slice(0, 220));
await page.screenshot({ path: out });
console.log("wrote", out);
await browser.close();
