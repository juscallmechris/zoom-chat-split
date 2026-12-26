// Loads the add-on into Chromium against test/mock.html. Run: node test/run.js [screenshot.png]
const { chromium } = require("playwright"), fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert");
(async () => {
  const ext = path.join(__dirname, "..");
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "zcs-")), {
    channel: "chromium", headless: true, viewport: { width: 380, height: 640 }, deviceScaleFactor: 2,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`]
  });
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", e => errs.push(e.message));
  await ctx.route("https://app.zoom.us/**", r => r.fulfill({ contentType: "text/html", body: fs.readFileSync(path.join(__dirname, "mock.html"), "utf8") }));
  await p.goto("https://app.zoom.us/wc/123/join");
  const sent = () => p.evaluate(() => sent), last = async () => (await sent()).slice(-1)[0];
  const row = n => p.locator("#zcs .row", { hasText: n }), msg = t => p.locator("#zcs .line", { hasText: t });
  const say = async t => { await p.fill("#zcs textarea", t); await p.click("#zcs .send"); };
  const act = async (t, label) => { await msg(t).hover(); await msg(t).getByLabel(label).click(); };
  const until = async (f, what) => { for (let i = 0; i < 80; i++) { if (await f()) return; await p.waitForTimeout(100); } assert.fail("timed out: " + what); };
  const step = async (n, f) => { await f(); console.log("ok  " + n); };
  const back = () => p.click("#zcs .back");
  await p.waitForSelector("#zcs .row"); await p.waitForTimeout(2500);

  await step("splits DMs from Everyone", async () => {
    assert.equal(await row("Ana").filter({ hasText: "Sure, one minute" }).count(), 1);
    assert.equal(await row("Ben").filter({ hasText: "Are you free" }).count(), 1);
  });
  await step("sends a DM even when Zoom enables Send late", async () => {
    await p.evaluate(() => { window.slow = 500; });
    await row("Can you share").or(row("Sure, one minute")).first().click(); await say("Here they are");
    await until(async () => (await sent()).length === 1, "DM"); assert.deepEqual(await last(), { to: "Ana", text: "Here they are" });
    await until(() => msg("Here they are").count(), "shown"); await p.evaluate(() => { window.slow = 0; });
  });
  await step("replies to a DM privately, and files it in that DM", async () => {
    await act("Can you share", "Reply to this message"); await say("Q3 is attached");
    await until(async () => (await sent()).length === 2, "reply"); assert.deepEqual(await last(), { to: "Ana", text: "Q3 is attached", root: "m4" });
    await until(() => msg("Q3 is attached").count(), "reply shown in Ana's DM");
    await until(async () => !(await p.locator("#zcs .rebar").count()), "reply bar cleared");
  });
  await step("next message after a reply is an ordinary DM", async () => {
    await say("Anything else?"); await until(async () => (await sent()).length === 3, "send"); assert.deepEqual(await last(), { to: "Ana", text: "Anything else?" });
  });
  await step("adds and removes a reaction", async () => {
    await act("Can you share", "Add reaction"); await p.click('#zcs .pick button[title="Thumbs Up"]');
    await until(() => p.locator("#zcs .reacts button.on").count(), "pill");
    if (process.argv[2]) { await act("Sure, one", "Reply to this message"); await act("Sure, one", "Add reaction"); await p.waitForSelector("#zcs .pick"); await p.waitForTimeout(300); await p.screenshot({ path: process.argv[2] }); await p.click('#zcs [aria-label="Cancel reply"]'); await act("Sure, one", "Add reaction"); }
    await p.click("#zcs .reacts button.on"); await until(async () => !(await p.locator("#zcs .reacts").count()), "pill gone");
    assert.deepEqual(await p.evaluate(() => votes), [["m4", "Thumbs Up"], ["m4", "Thumbs Up"]]);
  });
  await step("host can switch back to Everyone", async () => {
    await back(); await row("Everyone").click(); await say("Hi all");
    await until(async () => (await sent()).length === 4, "all"); assert.deepEqual(await last(), { to: "Everyone", text: "Hi all" });
  });
  await step("replies to an old message that Zoom isn't rendering", async () => {
    await act("Loud and clear", "Reply to this message"); await say("Great"); await until(async () => (await sent()).length === 5, "old reply");
    assert.deepEqual(await last(), { to: "Everyone", text: "Great", root: "m2" });
  });
  await step("someone else's private threaded reply stays private", async () => {
    await p.evaluate(() => { add(1, 100, "Got it, thanks", "m4"); }); await p.waitForTimeout(600);
    assert.equal(await msg("Got it, thanks").count(), 0); await back(); await until(() => row("Got it, thanks").filter({ hasText: "Ana" }).count(), "in Ana's DM");
  });
  await step("typing isn't disturbed by an incoming message", async () => {
    await row("Everyone").click(); await p.fill("#zcs textarea", "half a tho"); await p.locator("#zcs textarea").press("Home");
    await p.evaluate(() => { add(2, 0, "Interrupting"); }); await until(() => msg("Interrupting").count(), "incoming");
    await p.keyboard.type("X"); assert.equal(await p.inputValue("#zcs textarea"), "Xhalf a tho");
  });
  await step("says so when Zoom doesn't take a message", async () => {
    await p.evaluate(() => { window.jam = true; }); await say("stuck"); await until(() => p.locator("#zcs .err", { hasText: "didn't take" }).count(), "error"); await p.evaluate(() => { window.jam = false; });
  });
  await step("More opens Zoom's picker on the same message", async () => {
    await act("Interrupting", "Add reaction"); await p.click('#zcs .pick button:has-text("More")'); await until(() => p.evaluate(() => window.moreFor), "more");
    assert.equal(await p.locator("#zcs").isHidden(), true); await p.click("#zcs-restore");
  });
  await step("explains when reactions are off", async () => {
    await p.evaluate(() => { window.noVotes = true; draw(); }); await act("Interrupting", "Add reaction"); await until(() => p.locator("#zcs-toast.bad", { hasText: "turned them off" }).count(), "toast");
  });
  assert.deepEqual(errs, []); await ctx.close();
})().catch(e => { console.error("FAIL", e); process.exit(1); });
