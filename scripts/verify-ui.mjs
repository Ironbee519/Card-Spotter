import puppeteer from "puppeteer-core";

const url = process.argv[2] ?? "http://127.0.0.1:43123/";
const shot = process.argv[3] ?? "/tmp/ui";
const browser = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: [
    "--no-sandbox",
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    ...(process.env.FAKE_VIDEO ? [`--use-file-for-fake-video-capture=${process.env.FAKE_VIDEO}`] : []),
  ],
});
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true });
const logs = [];
page.on("console", (msg) => logs.push(`${msg.type()}: ${msg.text()}`));
page.on("pageerror", (err) => logs.push(`pageerror: ${err.message}`));
await page.goto(url, { waitUntil: "networkidle0", timeout: 60000 });
await page.waitForFunction(
  () => {
    const name = document.querySelector("h2")?.textContent ?? "";
    return name && name !== "Getting ready";
  },
  { timeout: 45000 },
);
await page.screenshot({ path: `${shot}-start.png` });
const startName = await page.$eval("h2", (el) => el.textContent);
console.log("start", JSON.stringify(startName));

if (!process.env.FAKE_VIDEO) {
  const names = [];
  for (let i = 0; i < 3; i++) {
    await page.click("button::-p-text(Try a sample)");
    await page.waitForFunction(
      (previous) => {
        const name = document.querySelector("h2")?.textContent ?? "";
        return name && name !== previous && name !== "Getting ready" && name !== "No card yet" && name !== "Not sure yet";
      },
      { timeout: 20000 },
      names.at(-1) ?? startName,
    );
    const name = await page.$eval("h2", (el) => el.textContent);
    names.push(name);
    await page.screenshot({ path: `${shot}-sample-${i + 1}.png` });
    console.log("sample", i + 1, JSON.stringify(name));
  }
} else {
  await page.waitForFunction(
    () => /of (Spades|Hearts|Diamonds|Clubs)/.test(document.querySelector("h2")?.textContent ?? ""),
    { timeout: 20000 },
  );
  const name = await page.$eval("h2", (el) => el.textContent);
  await page.screenshot({ path: `${shot}-live.png` });
  console.log("live", JSON.stringify(name));
}

const errors = logs.filter((line) => /error|pageerror|fail/i.test(line));
console.log("console errors", errors.length);
for (const line of errors.slice(0, 12)) console.log(line);
await browser.close();
