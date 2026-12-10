/* Opt-in composed-browser qualification. No catalogue writes or test users.
 * Requires a running opt-in deployment, an existing authorised test account,
 * and its configured model. Native turns may incur provider charges.
 *
 * MAGDA_E2E_URL=https://... MAGDA_E2E_USERNAME=... \
 * MAGDA_E2E_PASSWORD_FILE=/private/path MAGDA_E2E_OUTPUT=/tmp/chat-e2e \
 * [MAGDA_PLAYWRIGHT_MODULE=/path/to/playwright] [MAGDA_BROWSER_EXECUTABLE=...] \
 * node test/agent-chat.e2e.cjs
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.MAGDA_PLAYWRIGHT_MODULE ||
    "playwright");
const base = new URL(process.env.MAGDA_E2E_URL).toString().replace(/\/$/, "");
const output =
    process.env.MAGDA_E2E_OUTPUT || path.resolve(".qualification/chat-browser");
const checks = [];
function check(name, condition, detail) {
    assert.ok(condition, `${name}: ${detail || ""}`);
    checks.push({ name, passed: true, ...(detail ? { detail } : {}) });
    console.log(`PASS ${name}`);
}
(async () => {
    fs.mkdirSync(output, { recursive: true });
    const browser = await chromium.launch({
        ...(process.env.MAGDA_BROWSER_EXECUTABLE
            ? { executablePath: process.env.MAGDA_BROWSER_EXECUTABLE }
            : {})
    });
    const context = await browser.newContext({
        ignoreHTTPSErrors: true,
        viewport: { width: 1440, height: 900 }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(45000);
    const writes = [];
    const failures = [];
    const observedStates = [];
    const isStatusResponse = (r) =>
        r.request().method() === "GET" &&
        new URL(r.url()).pathname.endsWith("/api/v0/agent/session");
    page.on("pageerror", (e) => failures.push(String(e).slice(0, 2000)));
    page.on("response", (r) => {
        if (isStatusResponse(r) && r.ok())
            r.json()
                .then((body) => observedStates.push(body.state))
                .catch(() => {});
        if (r.status() >= 400)
            failures.push(`${r.status()} ${new URL(r.url()).pathname}`);
    });
    page.on("request", (r) => {
        if (
            /\/api\/v0\/agent\/session(?:\?|$|\/)/.test(r.url()) &&
            r.method() !== "GET"
        )
            writes.push(r.method() + " " + new URL(r.url()).pathname);
    });
    const frame = () => page.frameLocator('iframe[title="Chat to Magda"]');
    const editor = () => frame().locator('[contenteditable="true"]');
    const send = async (text) => {
        await editor().fill(text);
        await editor().press("Enter");
        // Context preparation is asynchronous: wait for admitted native activity
        // before ever treating absence of Stop as a completed turn.
        await frame()
            .getByRole("button", { name: "Stop generating", exact: true })
            .waitFor();
    };
    const idle = async () => {
        await frame()
            .getByRole("button", { name: "Stop generating", exact: true })
            .waitFor({ state: "hidden", timeout: 180000 });
    };
    try {
        await page.goto(`${base}/account`);
        await page
            .locator('input[name="username"]')
            .fill(process.env.MAGDA_E2E_USERNAME);
        await page
            .locator('input[name="password"]')
            .fill(
                fs
                    .readFileSync(process.env.MAGDA_E2E_PASSWORD_FILE, "utf8")
                    .trim()
            );
        await page.locator('input[type="submit"]').click();
        await page.waitForURL(/sign-in-redirect\?result=success|\/home/);
        // Let the real sign-in redirect finish and populate account state before
        // initiating another navigation (do not cancel the document mid-login).
        await page
            .getByRole("link", { name: "Sign Out", exact: true })
            .waitFor();
        await page.goto(`${base}/home`);
        await page
            .getByRole("button", { name: "Chat to Magda", exact: true })
            .waitFor();
        check(
            "launcher does not mount a hidden runtime",
            (await page.locator("iframe").count()) === 0
        );
        check("launcher does not provision a workspace", writes.length === 0);
        await page
            .getByRole("button", { name: "Chat to Magda", exact: true })
            .click();
        // No second Start/Resume click: only the launcher creates preparation intent.
        await editor().waitFor({ timeout: 120000 });
        const initialState = observedStates[0];
        assert.ok(
            [
                "READY",
                "ABSENT",
                "SUSPENDED",
                "SUSPENDING",
                "ALLOCATING",
                "BOOTSTRAPPING",
                "RESUMING"
            ].includes(initialState),
            `Unexpected initial preparation state: ${initialState}`
        );
        const expectedOpeningWrites = [
            "ABSENT",
            "SUSPENDED",
            "SUSPENDING"
        ].includes(initialState)
            ? 1
            : 0;
        check(
            "deliberate opening prepares once without another lifecycle click",
            // A concurrent client may move initial SUSPENDING directly into
            // provisioning/READY before we confirm SUSPENDED; then observe only.
            initialState === "SUSPENDING"
                ? writes.length <= 1
                : writes.length === expectedOpeningWrites,
            `initial=${initialState}, writes=${writes.length}`
        );
        if (initialState === "ABSENT")
            check(
                "initial absent workspace starts once",
                /POST .*\/agent\/session$/.test(writes[0] || "")
            );
        if (
            initialState === "SUSPENDED" ||
            (initialState === "SUSPENDING" && writes.length === 1)
        )
            check(
                "initial suspended workspace resumes once",
                /POST .*\/agent\/session\/resume$/.test(writes[0] || "")
            );
        await page
            .getByRole("button", {
                name: "Open in Agent Workspace",
                exact: true
            })
            .waitFor({ state: "visible" });
        await page.waitForFunction(
            () =>
                ![...document.querySelectorAll("button")].find(
                    (b) => b.textContent === "Open in Agent Workspace"
                )?.disabled
        );
        await page.evaluate(() => {
            const f = document.querySelector('iframe[title="Chat to Magda"]');
            window.__chatQualification = {
                frame: f,
                doc: f.contentDocument,
                src: f.src,
                messages: []
            };
            window.addEventListener("message", (e) => {
                if (
                    e.source === f.contentWindow &&
                    e.data?.channel === "magda-agent-workspace"
                )
                    window.__chatQualification.messages.push(e.data);
            });
        });
        const data = await page.evaluate(async () => {
            const r = await fetch(
                "/api/v0/search/datasets?query=water&limit=2"
            );
            if (!r.ok)
                throw new Error("Cannot read existing qualification records");
            const datasets = (await r.json()).dataSets;
            return datasets.map((d) => ({
                id: d.identifier,
                title: d.title,
                distributionId: d.distributions?.[0]?.identifier
            }));
        });
        assert.ok(
            data.length,
            "Provide an existing readable dataset for link qualification"
        );
        const dataset = `/dataset/${encodeURIComponent(data[0].id)}`;
        const distribution = data[0].distributionId
            ? `${dataset}/distribution/${encodeURIComponent(
                  data[0].distributionId
              )}`
            : null;
        const links = `[Qualification dataset](${dataset})\n[Qualification search](/search?q=water%20quality)${
            distribution
                ? `\n[Qualification distribution](${distribution})`
                : ""
        }`;
        await send(
            `UI qualification only; do not modify the catalogue. Reply with exactly these ordinary Markdown links, not a code block and no other text:\n${links}`
        );
        await frame()
            .getByRole("link", { name: "Qualification dataset", exact: true })
            .waitFor({ timeout: 180000 });
        await idle();
        check("native model turn and catalogue Markdown rendering", true);
        await send(
            "Browser continuity qualification only. Run a shell command that sleeps for 40 seconds then prints CHAT_CONTINUITY_OK. Do not access or modify catalogue data. After it finishes reply with the marker."
        );
        await frame()
            .getByRole("button", { name: "Stop generating", exact: true })
            .waitFor();
        await editor().fill("UNSENT_CHAT_QUALIFICATION_DRAFT");
        const beforeWrites = writes.length;
        for (let i = 0; i < 5; i++)
            await page
                .locator(".magda-agent-chat-toolbar button[aria-pressed]")
                .click();
        await page.setViewportSize({ width: 500, height: 780 });
        await frame()
            .getByRole("link", { name: "Qualification dataset", exact: true })
            .click();
        await page.waitForURL(new RegExp(encodeURIComponent(data[0].id)));
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goBack();
        await page.goForward();
        const continuity = await page.evaluate(() => {
            const q = window.__chatQualification,
                f = document.querySelector('iframe[title="Chat to Magda"]');
            return {
                frame: f === q.frame,
                doc: f.contentDocument === q.doc,
                src: f.src === q.src,
                draft: f.contentDocument.querySelector(
                    '[contenteditable="true"]'
                )?.textContent,
                grid: getComputedStyle(
                    f.contentDocument.querySelector("[data-sidebar-collapsed]")
                ).gridTemplateColumns
            };
        });
        check(
            "same iframe document and URL across active-turn toggle/resize/SPA/back-forward",
            continuity.frame && continuity.doc && continuity.src
        );
        check(
            "unsent draft survives active-turn layout and route changes",
            continuity.draft === "UNSENT_CHAT_QUALIFICATION_DRAFT"
        );
        check(
            "left sidebar is zero width even in expanded lite mode",
            continuity.grid.startsWith("0px "),
            continuity.grid
        );
        check(
            "no toggle/navigation lifecycle writes",
            writes.length === beforeWrites
        );
        await page
            .locator('.magda-agent-chat-drawer button[aria-label="Close"]')
            .click();
        await page
            .getByRole("button", { name: "Continue viewing", exact: true })
            .click();
        check(
            "active close warning can keep the same runtime",
            (await page.locator('iframe[title="Chat to Magda"]').count()) === 1
        );
        await idle();
        await frame()
            .getByText("CHAT_CONTINUITY_OK", { exact: true })
            .waitFor({ timeout: 180000 });
        await editor().fill("");
        await send(
            "Reply with the exact datasetId from the current Magda page context as plain text; no tools."
        );
        await frame()
            .getByText(/Current Magda page context/)
            .first()
            .waitFor();
        await idle();
        check(
            "next-turn context contains committed dataset, not previous route",
            (await frame().locator("body").innerText()).includes(
                `\"datasetId\":\"${data[0].id}\"`
            )
        );
        await frame()
            .getByRole("link", { name: "Qualification search", exact: true })
            .click();
        await page.waitForURL(/\/search\?q=water\+quality/);
        check(
            "search link navigates parent SPA",
            (
                await page.locator(".magda-agent-chat-context").innerText()
            ).includes("water quality")
        );
        await page
            .getByRole("button", { name: "Clear page context", exact: true })
            .click();
        check(
            "page context can be cleared without submission",
            (
                await page.locator(".magda-agent-chat-context").innerText()
            ).includes("No live page context")
        );
        await send(
            "Running-turn handoff qualification. Run a shell command sleeping for 30 seconds and printing CHAT_HANDOFF_OK. Do not access or modify catalogue data. After completion reply with the printed marker."
        );
        const session = await page.evaluate(
            () =>
                Object.entries(sessionStorage).find(([k]) =>
                    k.startsWith("magda.agent-chat.session.")
                )?.[1]
        );
        await page
            .getByRole("button", {
                name: "Open in Agent Workspace",
                exact: true
            })
            .click();
        await page
            .getByRole("button", {
                name: "Continue in Agent Workspace",
                exact: true
            })
            .click();
        await page.waitForURL(/\/settings\/agent-workspace\?sessionId=/);
        const full = page.frameLocator('iframe[title="Agent Workspace"]');
        await full
            .getByRole("link", { name: "Qualification dataset", exact: true })
            .waitFor();
        check(
            "handoff selects exact same session with saved history",
            new URL(page.url()).searchParams.get("sessionId") === session
        );
        check(
            "handoff unmounts drawer runtime rather than keeping hidden writer",
            (await page.locator('iframe[title="Chat to Magda"]').count()) === 0
        );
        await full
            .getByText("CHAT_HANDOFF_OK", { exact: true })
            .waitFor({ timeout: 180000 });
        check(
            "running native task remains accessible and completes after handoff",
            true
        );
        const popupPromise = page.waitForEvent("popup");
        await full
            .getByRole("link", { name: "Qualification dataset", exact: true })
            .click();
        const popup = await popupPromise;
        await popup.waitForLoadState("domcontentloaded");
        check(
            "same saved catalogue link opens separate tab in ordinary Workspace",
            new URL(popup.url()).pathname.endsWith(dataset) &&
                page.url().includes("/settings/agent-workspace")
        );
        await popup.close();
        await page
            .getByRole("button", { name: "Full screen", exact: true })
            .click();
        const fullNode = await page
            .locator('iframe[title="Agent Workspace"]')
            .elementHandle();
        await page
            .getByRole("button", { name: "Exit full screen", exact: true })
            .click();
        check(
            "ordinary full Workspace fullscreen still preserves iframe",
            await fullNode.evaluate((el) => el.isConnected)
        );
        await page.screenshot({
            path: path.join(output, "workspace-handoff.png")
        });
        await page.goto(`${base}/home`);
        await page
            .getByRole("button", { name: "Chat to Magda", exact: true })
            .click();
        await editor().waitFor();
        await frame()
            .getByRole("link", { name: "Qualification dataset", exact: true })
            .waitFor();
        check(
            "reopen preserves dedicated session and existing history",
            await page.evaluate(
                (expected) =>
                    Object.entries(sessionStorage).some(
                        ([key, value]) =>
                            key.startsWith("magda.agent-chat.session.") &&
                            value === expected
                    ),
                session
            )
        );
        const responsiveNode = await page
            .locator('iframe[title="Chat to Magda"]')
            .elementHandle();
        await page.setViewportSize({ width: 390, height: 844 });
        const mobile = await page.evaluate(() => {
            const rect = (selector) =>
                document
                    .querySelector(selector)
                    .getBoundingClientRect()
                    .toJSON();
            return {
                width: innerWidth,
                iframe: rect('iframe[title="Chat to Magda"]'),
                title: rect(".rs-drawer-title"),
                toolbar: rect(".magda-agent-chat-toolbar")
            };
        });
        check(
            "mobile drawer is viewport width with a non-overlapping title and toolbar",
            mobile.iframe.width === mobile.width &&
                mobile.title.bottom <= mobile.toolbar.top &&
                mobile.toolbar.right <= mobile.width
        );
        check(
            "redundant mobile expand control is omitted",
            !(await page
                .getByRole("button", { name: "Full screen", exact: true })
                .isVisible())
        );
        await page.screenshot({ path: path.join(output, "mobile-drawer.png") });
        await page.setViewportSize({ width: 1440, height: 900 });
        check(
            "crossing mobile breakpoint preserves runtime node",
            await responsiveNode.evaluate((el) => el.isConnected)
        );
        await send(
            "Close and reopen qualification only. Run a shell command sleeping for 20 seconds and printing CHAT_CLOSE_REOPEN_OK. Do not access or modify catalogue data. Reply with the printed marker after it finishes."
        );
        await page
            .locator('.magda-agent-chat-drawer button[aria-label="Close"]')
            .click();
        await page
            .getByRole("button", { name: "Close chat", exact: true })
            .click();
        check(
            "confirmed active close removes all runtime iframes",
            (await page.locator("iframe").count()) === 0
        );
        // Intentionally leave no client connected briefly; this is not cancellation.
        await page.waitForTimeout(1000);
        await page
            .getByRole("button", { name: "Chat to Magda", exact: true })
            .click();
        await frame()
            .getByText("CHAT_CLOSE_REOPEN_OK", { exact: true })
            .waitFor({ timeout: 180000 });
        check(
            "active close and reopen reconnect to the same completing conversation",
            await page.evaluate(
                (expected) =>
                    Object.entries(sessionStorage).some(
                        ([key, value]) =>
                            key.startsWith("magda.agent-chat.session.") &&
                            value === expected
                    ),
                session
            )
        );
        await idle();
        await page
            .locator('.magda-agent-chat-drawer button[aria-label="Close"]')
            .click();
        check(
            "idle close disconnects and restores launcher focus",
            (await page.locator("iframe").count()) === 0 &&
                (await page
                    .getByRole("button", { name: "Chat to Magda", exact: true })
                    .evaluate((el) => el === document.activeElement))
        );
        if (process.env.MAGDA_E2E_IDLE_SUSPEND_TIMEOUT_MS) {
            const suspendTimeout = Number(
                process.env.MAGDA_E2E_IDLE_SUSPEND_TIMEOUT_MS
            );
            assert.ok(
                Number.isSafeInteger(suspendTimeout) &&
                    suspendTimeout > 0 &&
                    suspendTimeout <= 3600000,
                "Supply an explicit bounded idle-suspension timeout"
            );
            await page
                .getByRole("button", { name: "Chat to Magda", exact: true })
                .click();
            await editor().waitFor({ timeout: 120000 });
            const writesBeforeSuspension = writes.length;
            // Exercise the real deployment's idle policy without resets, deletes,
            // fabricated status, extra prompts, or altered backend timeouts.
            const resumeLater = page.getByRole("button", {
                name: "Resume Agent Workspace",
                exact: true
            });
            await resumeLater.waitFor({ timeout: suspendTimeout });
            check(
                "later real idle suspension disconnects runtime and waits for explicit resume",
                (await page.locator("iframe").count()) === 0 &&
                    writes.length === writesBeforeSuspension
            );
            const refreshed = page.waitForResponse(isStatusResponse);
            await page.evaluate(() =>
                document.dispatchEvent(new Event("visibilitychange"))
            );
            assert.equal((await (await refreshed).json()).state, "SUSPENDED");
            await page.setViewportSize({ width: 800, height: 700 });
            await page
                .getByRole("button", { name: "Chat to Magda", exact: true })
                .evaluate((el) => el.click());
            await page.setViewportSize({ width: 1440, height: 900 });
            check(
                "visibility resize and repeated launcher activation do not renew preparation",
                writes.length === writesBeforeSuspension &&
                    (await resumeLater.isVisible())
            );
            await resumeLater.click();
            await editor().waitFor({ timeout: 120000 });
            await frame()
                .getByRole("link", {
                    name: "Qualification dataset",
                    exact: true
                })
                .waitFor();
            check(
                "explicit later resume writes once and restores the same conversation",
                writes.length === writesBeforeSuspension + 1 &&
                    /POST .*\/agent\/session\/resume$/.test(
                        writes[writes.length - 1]
                    ) &&
                    (await page.evaluate(
                        (expected) =>
                            Object.entries(sessionStorage).some(
                                ([key, value]) =>
                                    key.startsWith(
                                        "magda.agent-chat.session."
                                    ) && value === expected
                            ),
                        session
                    ))
            );
            await page
                .locator('.magda-agent-chat-drawer button[aria-label="Close"]')
                .click();
        }
        fs.writeFileSync(
            path.join(output, "results.json"),
            JSON.stringify(
                { checks, lifecycleWrites: writes, observedStates, failures },
                null,
                2
            )
        );
    } catch (error) {
        await page
            .screenshot({ path: path.join(output, "failure.png") })
            .catch(() => {});
        fs.writeFileSync(
            path.join(output, "results.json"),
            JSON.stringify(
                {
                    checks,
                    error: String(error),
                    lifecycleWrites: writes,
                    failures
                },
                null,
                2
            )
        );
        throw error;
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
