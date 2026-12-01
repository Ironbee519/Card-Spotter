import puppeteer from "puppeteer-core";

const url = process.argv[2] ?? "http://127.0.0.1:43123/";
const out = process.argv[3] ?? "/tmp/combos";

async function pick(page, slot, rank, suit) {
  await page.click(`[data-slot="${slot}"]`);
  await page.click(`[data-rank="${rank}"]`);
  await page.click(`[data-suit="${suit}"]`);
}

const browser = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true });
page.on("pageerror", (error) => console.log("PAGE", error.message));
page.on("console", (msg) => {
  if (msg.type() === "error") console.log("ERR", msg.text().slice(0, 300));
});
await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
await page.waitForSelector('[data-tab="combos"]', { timeout: 120000 });
await page.click('[data-tab="combos"]');
await pick(page, "h0", "A", "spades");
await pick(page, "h1", "K", "spades");
await pick(page, "b0", "Q", "spades");
await pick(page, "b1", "J", "spades");
await pick(page, "b2", "2", "hearts");
await page.waitForFunction(() => /Your hand:/.test(document.body.innerText) && /Flop/.test(document.body.innerText), { timeout: 30000 });
await page.screenshot({ path: `${out}-flop.png` });
console.log("flop", (await page.$eval(".combos-line", (el) => el.textContent))?.slice(0, 180));

await pick(page, "b3", "4", "diamonds");
await page.waitForFunction(() => /Turn/.test(document.body.innerText), { timeout: 20000 });
await page.screenshot({ path: `${out}-turn.png` });
console.log("turn", (await page.$eval(".combos-line", (el) => el.textContent))?.slice(0, 180));

await pick(page, "b4", "9", "spades");
await page.waitForFunction(() => /River/.test(document.body.innerText) && /990/.test(document.body.innerText), { timeout: 20000 });
await page.screenshot({ path: `${out}-river.png` });
console.log("river", await page.$eval(".your-hand", (el) => el.textContent));
console.log("line", await page.$eval(".combos-line", (el) => el.textContent));

await page.click('[data-list="beats"]');
await page.waitForSelector(".hand-list", { timeout: 10000 });
await page.evaluate(() => document.querySelector(".hand-list")?.scrollIntoView({ block: "start" }));
await page.screenshot({ path: `${out}-beats.png` });
const first = await page.$eval(".hand-list li", (el) => el.textContent?.replace(/\s+/g, " ").trim() ?? "");
console.log("first beat", first.slice(0, 160));
await page.click('[data-tab="spot"]');
await page.waitForSelector(".stage h1");
console.log("spotter", await page.$eval(".stage h1", (el) => el.textContent));
await browser.close();
