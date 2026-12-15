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
    const send = async (text, useSendButton = false) => {
        const previousTurn = await frame()
            .locator("[data-chat-turn]")
            .evaluateAll((nodes) =>
                Math.max(
                    -1,
                    ...nodes
                        .map((n) => Number(n.getAttribute("data-chat-turn")))
                        .filter(Number.isFinite)
                )
            );
        await editor().fill(text);
        // File upload publication and editor key handling settle independently.
        // The native button waits for its own upload-ready enabled state.
        if (useSendButton)
            await frame()
                .getByRole("button", { name: "Send message", exact: true })
                .click();
        else await editor().press("Enter");
        // Context preparation is async. Require admitted activity OR a genuinely
        // new settled native assistant tail (a very short reply may finish before
        // the driver observes Stop); never mistake an unchanged idle UI for success.
        await page.waitForFunction((previous) => {
            const doc = document.querySelector('iframe[title="Chat to Magda"]')
                ?.contentDocument;
            if (!doc) return false;
            return (
                [
                    ...doc.querySelectorAll(
                        'button[aria-label="Stop generating"]'
                    )
                ].some((el) => el.getClientRects().length > 0) ||
                [
                    ...doc.querySelectorAll(
                        "[data-turn-tail][data-actions-reveal]"
                    )
                ].some(
                    (el) => Number(el.getAttribute("data-turn-tail")) > previous
                )
            );
        }, previousTurn);
    };
    const idle = async () => {
        await frame()
            .getByRole("button", { name: "Stop generating", exact: true })
            .waitFor({ state: "hidden", timeout: 180000 });
    };
    // Pinned native DOM contracts, not a replacement conversation renderer.
    const lastTurn = () =>
        frame()
            .locator("[data-chat-turn]")
            .evaluateAll((nodes) => {
                const turn = Math.max(
                    ...nodes
                        .map((n) => Number(n.getAttribute("data-chat-turn")))
                        .filter(Number.isFinite)
                );
                const current = nodes.filter(
                    (n) => Number(n.getAttribute("data-chat-turn")) === turn
                );
                return {
                    turn,
                    answer: current
                        .filter(
                            (n) =>
                                n.getAttribute("data-chat-flow-kind") ===
                                "assistant-step"
                        )
                        .map((n) => n.textContent)
                        .join("\n"),
                    user: current
                        .filter(
                            (n) =>
                                n.getAttribute("data-chat-flow-kind") === "user"
                        )
                        .map((n) => n.textContent)
                        .join("\n"),
                    tools: Math.max(
                        current.filter(
                            (n) =>
                                n.getAttribute("data-chat-flow-kind") ===
                                "tool-call"
                        ).length,
                        0,
                        ...[
                            ...document.querySelectorAll(
                                `[data-turn-process="${turn}"]`
                            )
                        ].map(
                            (n) =>
                                Number(
                                    n.getAttribute(
                                        "data-turn-process-tool-calls"
                                    )
                                ) || 0
                        )
                    )
                };
            });
    const screenshot = (name) =>
        page
            .locator(".magda-agent-chat-drawer")
            .screenshot({ path: path.join(output, name) });
    const noContextUi = async () =>
        (await page.locator(".magda-agent-chat-context").count()) === 0 &&
        (await page
            .getByRole("button", { name: "Clear page context", exact: true })
            .count()) === 0 &&
        !(await page
            .getByText("No live page context shared.", { exact: true })
            .count());
    const savedLink = async (surface, name) => {
        const link = surface.getByRole("link", { name, exact: true }).first();
        if (!(await link.isVisible()))
            await surface
                .locator("[data-conversation-scroll]")
                .evaluate((el) => {
                    el.scrollTop = 0;
                });
        await link.waitFor({ timeout: 180000 });
        return link;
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
        // Capture the real opening progress without an extra lifecycle click.
        const openingStatus = page.locator(".magda-agent-chat-status h2");
        if (
            await openingStatus
                .waitFor({ timeout: 5000 })
                .then(() => true)
                .catch(() => false)
        ) {
            check(
                "opening progress has one primary heading and secondary information",
                (await openingStatus.count()) === 1 &&
                    (await page
                        .locator(".magda-agent-chat-workspace-information")
                        .isVisible())
            );
            await screenshot("loading.png");
        }
        // No second Start/Resume click: only the launcher creates preparation intent.
        await editor().waitFor({ timeout: 120000 });
        await page
            .getByRole("dialog", { name: "Chat to Magda", exact: true })
            .waitFor();
        await frame()
            .getByRole("heading", { name: "Chat to Magda", exact: true })
            .waitFor();
        await frame()
            .getByText("Powered by Magda Agent Workspace", { exact: true })
            .waitFor();
        const welcomeHelp = frame().locator(".magda-dsh-hero-help");
        const about = welcomeHelp.locator("details");
        const summary = about.locator("summary");
        const helpContent = about.locator(".magda-dsh-hero-help-content");
        await summary.waitFor();
        assert.equal(
            (await summary.innerText()).trim(),
            "About Magda Agent Workspace"
        );
        check(
            "native blank lite welcome uses the full introductory product name and collapsed About help",
            (await about.evaluate((el) => !el.open)) &&
                (await welcomeHelp.innerText()).trim() ===
                    "About Magda Agent Workspace"
        );
        check(
            "all welcome explanations are inside the optional native disclosure",
            (await welcomeHelp.evaluate(
                (el) =>
                    el.children.length === 1 &&
                    el.firstElementChild.tagName === "DETAILS"
            )) && (await helpContent.count()) === 1
        );
        const welcomeWrites = writes.length;
        const welcomeNode = await page
            .locator('iframe[title="Chat to Magda"]')
            .elementHandle();
        await page.evaluate(() => {
            window.__welcomeDocument = document.querySelector(
                'iframe[title="Chat to Magda"]'
            ).contentDocument;
        });
        await screenshot("welcome.png");
        await summary.click();
        check(
            "mouse opens the native About disclosure",
            await about.evaluate((el) => el.open)
        );
        const featureCopy = await helpContent.innerText();
        check(
            "expanded help explains the four features and durable sign-out retention without repetitive technical copy",
            [
                "Context-aware assistance",
                "catalogue page you're viewing",
                "Shared workspace",
                "Continue your conversations",
                "Automatic pause and resume",
                "pauses after inactivity",
                "Temporary workspace",
                "Signing out removes",
                "conversations and local files",
                "Ask the agent to save important results as datasets in Magda before signing out."
            ].every((text) => featureCopy.includes(text)) &&
                !/configured server-side|provider inference|each submitted|unrelated|does not send a prompt|Export or download|download important results/.test(
                    featureCopy
                )
        );
        await screenshot("welcome-expanded.png");
        await summary.click();
        check(
            "mouse closes About without replacing the welcome or composer",
            (await about.evaluate((el) => !el.open)) &&
                (await editor().isVisible())
        );
        await summary.focus();
        await summary.press("Enter");
        check(
            "Enter expands the native keyboard-accessible About disclosure",
            await about.evaluate((el) => el.open)
        );
        await summary.press("Space");
        check(
            "Space collapses the native About disclosure",
            await about.evaluate((el) => !el.open)
        );
        for (const viewport of [
            { width: 390, height: 600 },
            { width: 320, height: 420 },
            { width: 680, height: 500 }
        ]) {
            await page.setViewportSize(viewport);
            await summary.focus();
            await summary.press("Enter");
            const layout = await helpContent.evaluate((el) => ({
                horizontalOverflow: el.scrollWidth > el.clientWidth + 1,
                scrollable: el.scrollHeight > el.clientHeight + 1,
                height: el.getBoundingClientRect().height,
                tabIndex: el.tabIndex,
                region: el.getAttribute("role")
            }));
            check(
                `expanded About reflows and remains keyboard-scrollable at ${viewport.width}x${viewport.height}`,
                !layout.horizontalOverflow &&
                    layout.height > 0 &&
                    layout.tabIndex === 0 &&
                    layout.region === "region",
                JSON.stringify(layout)
            );
            await helpContent.focus();
            if (layout.scrollable) {
                await helpContent.press("End");
                await page.waitForFunction(() => {
                    const el = document
                        .querySelector('iframe[title="Chat to Magda"]')
                        .contentDocument.querySelector(
                            ".magda-dsh-hero-help-content"
                        );
                    // Native End uses smooth scrolling; require its final
                    // position rather than sampling the first animation frame.
                    return (
                        el.scrollTop + el.clientHeight >= el.scrollHeight - 2
                    );
                });
                check(
                    `keyboard can reach the retention guidance at ${viewport.width}x${viewport.height}`,
                    await helpContent.evaluate(
                        (el) =>
                            el.scrollTop + el.clientHeight >=
                            el.scrollHeight - 2
                    )
                );
            }
            await editor().scrollIntoViewIfNeeded();
            await editor().fill("UNSENT_WELCOME_HELP_LAYOUT_CHECK");
            const composer = await editor().boundingBox();
            check(
                `expanded help leaves the native composer usable at ${viewport.width}x${viewport.height}`,
                composer &&
                    composer.x >= 0 &&
                    composer.x + composer.width <= viewport.width + 1 &&
                    composer.y >= 0 &&
                    composer.y + composer.height <= viewport.height + 1
            );
            const nativeSend = frame().getByRole("button", {
                name: "Send message",
                exact: true
            });
            await nativeSend.scrollIntoViewIfNeeded();
            const sendButton = await nativeSend.boundingBox();
            const body = await page
                .locator(".magda-agent-chat-drawer .rs-drawer-body")
                .boundingBox();
            check(
                `wrapped toolbar leaves a viewport-bounded scrollable body at ${viewport.width}x${viewport.height}`,
                body &&
                    body.y >= 0 &&
                    body.y + body.height <= viewport.height + 1,
                JSON.stringify(body)
            );
            check(
                `expanded help keeps the native Send control reachable at ${viewport.width}x${viewport.height}`,
                sendButton &&
                    sendButton.x >= 0 &&
                    sendButton.x + sendButton.width <= viewport.width + 1 &&
                    sendButton.y >= 0 &&
                    sendButton.y + sendButton.height <= viewport.height + 1,
                JSON.stringify({ sendButton, viewport })
            );
            await editor().fill("");
            if (viewport.width === 320)
                await screenshot("welcome-expanded-mobile.png");
            const nativeWelcomeHeading = frame().getByRole("heading", {
                name: "Chat to Magda",
                exact: true
            });
            await nativeWelcomeHeading.scrollIntoViewIfNeeded();
            const headingRect = await nativeWelcomeHeading.boundingBox();
            const headerRect = await page
                .locator(".magda-agent-chat-drawer .rs-drawer-header")
                .boundingBox();
            check(
                `native welcome heading remains reachable above expanded help at ${viewport.width}x${viewport.height}`,
                headingRect &&
                    headerRect &&
                    headingRect.y >= headerRect.y + headerRect.height - 1 &&
                    headingRect.y + headingRect.height <= viewport.height + 1,
                JSON.stringify({ headingRect, headerRect })
            );
            await summary.focus();
            await summary.press("Space");
            check(
                `help can be collapsed by keyboard after scrolling at ${viewport.width}x${viewport.height}`,
                await about.evaluate((el) => !el.open)
            );
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        check(
            "About mouse keyboard resize and draft interactions preserve the same iframe document and send no prompt or lifecycle mutation",
            (await welcomeNode.evaluate(
                (el) =>
                    el.isConnected &&
                    el.contentDocument === window.__welcomeDocument
            )) &&
                writes.length === welcomeWrites &&
                (await frame().locator("[data-chat-turn]").count()) === 0
        );
        check(
            "no permanent context strip placeholder or manual clear action",
            await noContextUi()
        );
        await screenshot("welcome-keyboard-collapsed.png");
        const desktopHeader = await page.evaluate(() => {
            const header = document.querySelector(
                ".magda-agent-chat-drawer .rs-drawer-header"
            );
            const buttons = [...header.querySelectorAll("button")];
            const rects = buttons.map((b) =>
                b.getBoundingClientRect().toJSON()
            );
            return {
                rects,
                labels: buttons.map(
                    (b) => b.getAttribute("aria-label") || b.textContent.trim()
                ),
                title: !!header.querySelector(".rs-drawer-title"),
                height: header.getBoundingClientRect().height
            };
        });
        check(
            "compact desktop header keeps all three actions and Close on one accessible row",
            desktopHeader.rects.length === 4 &&
                !desktopHeader.title &&
                Math.max(...desktopHeader.rects.map((r) => r.top)) -
                    Math.min(...desktopHeader.rects.map((r) => r.top)) <
                    5 &&
                desktopHeader.height < 80 &&
                desktopHeader.labels.includes("Close") &&
                desktopHeader.labels.includes("Full screen")
        );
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
            let datasets = (await r.json()).dataSets;
            if (datasets.length === 1) {
                const all = await fetch("/api/v0/search/datasets?limit=20");
                if (!all.ok)
                    throw new Error(
                        "Cannot read an existing second qualification record"
                    );
                const other = (await all.json()).dataSets.find(
                    (d) => d.identifier !== datasets[0].identifier
                );
                if (other) datasets = [...datasets, other];
            }
            return datasets.map((d) => ({
                id: d.identifier,
                title: d.title,
                distributionId: d.distributions?.[0]?.identifier
            }));
        });
        assert.ok(
            data.length >= 2,
            "Provide a readable water-search dataset and one other readable catalogue dataset for explicit-reference qualification"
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
            "Tell me more about this dataset. Read catalogue metadata only; do not download files or modify anything. Identify the dataset title and identifier you are using."
        );
        await idle();
        const relevant = await lastTurn();
        check(
            "relevant deictic question uses the committed dataset with authorised catalogue tools; the user message stays as typed",
            relevant.tools > 0 &&
                !/magda-page-context|datasetId/.test(relevant.user) &&
                (relevant.answer.includes(data[0].id) ||
                    relevant.answer.includes(data[0].title))
        );
        const exitExpanded = page.getByRole("button", {
            name: "Exit full screen",
            exact: true
        });
        if (await exitExpanded.isVisible()) await exitExpanded.click();
        await screenshot("conversation.png");
        check(
            "native active conversation replaces blank branding with native title and tabs",
            (await frame()
                .getByRole("heading", { name: "Chat to Magda", exact: true })
                .count()) === 0 &&
                (await frame()
                    .getByRole("tab", { name: "Chat", exact: true })
                    .isVisible()) &&
                (await frame()
                    .getByRole("tab", { name: "Trajectory", exact: true })
                    .isVisible())
        );
        await send("Explain random forest briefly.");
        await idle();
        const unrelated = await lastTurn();
        check(
            "unrelated random-forest question is answered independently without tools; the user message carries no page data",
            /random forest|decision tree/i.test(unrelated.answer) &&
                unrelated.tools === 0 &&
                !/magda-page-context|datasetId/.test(unrelated.user)
        );
        await send(
            `Tell me about the dataset at ${base}/dataset/${encodeURIComponent(
                data[1].id
            )}. Use this explicit reference, not the current catalogue page. Read metadata only; do not download files or modify anything. Identify its title and identifier.`
        );
        await idle();
        const explicitDataset = await lastTurn();
        check(
            "explicit different dataset takes precedence over the current page",
            !/magda-page-context|datasetId/.test(explicitDataset.user) &&
                (explicitDataset.answer.includes(data[1].id) ||
                    explicitDataset.answer.includes(data[1].title))
        );
        await frame()
            .locator('input[type="file"]')
            .setInputFiles({
                name: "ambient-reference.csv",
                mimeType: "text/csv",
                buffer: Buffer.from("value\n5\n7\n9\n")
            });
        await frame()
            .locator('[title="ambient-reference.csv"]')
            .filter({ hasText: "CSV" })
            .waitFor();
        await send(
            "Sum the value column in the attached ambient-reference.csv. Use that file, not the current catalogue record. Reply with the numeric sum and file name.",
            true
        );
        await idle();
        const explicitFile = await lastTurn();
        check(
            "explicit uploaded CSV takes precedence over ambient dataset and native attachments still work",
            /\b21\b/.test(explicitFile.answer) &&
                explicitFile.answer.includes("ambient-reference.csv") &&
                !/magda-page-context|datasetId/.test(explicitFile.user)
        );
        fs.writeFileSync(
            path.join(output, "ambient-context-evidence.json"),
            JSON.stringify(
                { relevant, unrelated, explicitDataset, explicitFile },
                null,
                2
            )
        );
        await (await savedLink(frame(), "Qualification search")).click();
        await page.waitForURL(/\/search\?q=water\+quality/);
        check(
            "search link navigates parent SPA with automatic context and no dedicated strip",
            await noContextUi()
        );
        const chartName = `chat-ux-preview-${Date.now()}.png`;
        await send(
            `Native preview qualification only. Create a small PNG line chart of synthetic values 5, 7 and 9 as ${chartName} in the current working directory. Do not read or modify catalogue data or existing analysis files. Reply with the native file Markdown link [Qualification chart](${chartName}).`
        );
        await idle();
        // Native file previews render their own accessible activation control,
        // unlike catalogue anchors. Do not force a web-link role onto that UI.
        await frame().getByText("Qualification chart", { exact: true }).click();
        const preview = frame().locator(
            "[data-sidebar-right-panel][data-sidebar-right-open]"
        );
        await preview.waitFor();
        await preview.locator("img").waitFor();
        const previewNode = await page
            .locator('iframe[title="Chat to Magda"]')
            .elementHandle();
        const previewImage = await preview.locator("img").getAttribute("src");
        await page
            .getByRole("button", { name: "Full screen", exact: true })
            .click();
        await page
            .getByRole("button", { name: "Exit full screen", exact: true })
            .click();
        check(
            "native PNG preview remains open across outer fullscreen changes with the same iframe",
            (await previewNode.evaluate((el) => el.isConnected)) &&
                (await preview.locator("img").getAttribute("src")) ===
                    previewImage
        );
        await screenshot("native-preview.png");
        await frame()
            .getByRole("button", {
                name: "Collapse right sidebar",
                exact: true
            })
            .click();
        await send(
            "Running-turn handoff qualification. Run a shell command sleeping for 30 seconds and printing CHAT_HANDOFF_OK. Do not access or modify catalogue data. After completion reply with the printed marker."
        );
        const session = await page.evaluate(
            () =>
                Object.entries(sessionStorage).find(([k]) =>
                    k.startsWith("magda.agent-chat.session.")
                )?.[1]
        );
        // Settings reads ?sessionId once and then removes it, so record the
        // handoff URL as it is navigated to rather than reading it afterwards.
        const handoffUrls = [];
        const recordHandoff = (f) => {
            if (f === page.mainFrame()) handoffUrls.push(f.url());
        };
        page.on("framenavigated", recordHandoff);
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
        await page.waitForURL(/\/settings\/agent-workspace(?:\?|$)/);
        const full = page.frameLocator('iframe[title="Agent Workspace"]');
        await savedLink(full, "Qualification dataset");
        page.off("framenavigated", recordHandoff);
        const handoffIds = handoffUrls
            .map((u) => new URL(u))
            .filter((u) => u.pathname.endsWith("/settings/agent-workspace"))
            .map((u) => u.searchParams.get("sessionId"))
            .filter(Boolean);
        check(
            "handoff selects exact same session with saved history",
            handoffIds.length > 0 && handoffIds.every((id) => id === session),
            JSON.stringify(handoffIds)
        );
        check(
            "handoff session id is removed from the Settings URL once read",
            !new URL(page.url()).searchParams.has("sessionId")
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
        await (await savedLink(full, "Qualification dataset")).click();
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
        // Native branding mark and text button intentionally share this action.
        await full
            .getByRole("button", { name: "New session", exact: true })
            .last()
            .click();
        const fullMark = full.locator(".magda-dsh-hero-brand-mark");
        await fullMark.waitFor();
        const fullHeroTitle = full
            .locator('[class*="_titleGroup"]')
            .getByText("Agent Workspace", { exact: true });
        await fullHeroTitle.waitFor();
        check(
            "ordinary Workspace retains its native Agent Workspace welcome without chatbot branding or live-context help",
            (await fullHeroTitle.isVisible()) &&
                (await full
                    .getByText("Powered by Magda Agent Workspace", {
                        exact: true
                    })
                    .count()) === 0 &&
                (await full.locator(".magda-dsh-hero-help").count()) === 0
        );
        await page.goto(`${base}/home`);
        await page
            .getByRole("button", { name: "Chat to Magda", exact: true })
            .click();
        await editor().waitFor();
        await savedLink(frame(), "Qualification dataset");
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
                close: rect(
                    '.magda-agent-chat-drawer button[aria-label="Close"]'
                ),
                toolbar: rect(".magda-agent-chat-toolbar"),
                buttons: [
                    ...document.querySelectorAll(
                        ".magda-agent-chat-toolbar button"
                    )
                ]
                    .filter((b) => getComputedStyle(b).display !== "none")
                    .map((b) => b.getBoundingClientRect().toJSON())
            };
        });
        check(
            "mobile drawer keeps required toolbar actions and Close accessible without overlap",
            mobile.iframe.width === mobile.width &&
                mobile.toolbar.right <= mobile.close.left &&
                mobile.close.right <= mobile.width &&
                mobile.buttons.every(
                    (r) => r.left >= 0 && r.right <= mobile.close.left
                )
        );
        check(
            "redundant mobile expand control is omitted",
            !(await page
                .getByRole("button", { name: "Full screen", exact: true })
                .isVisible())
        );
        await page.screenshot({ path: path.join(output, "mobile-drawer.png") });
        await page.setViewportSize({ width: 320, height: 500 });
        const narrow = await page.evaluate(() => {
            const header = document.querySelector(
                ".magda-agent-chat-drawer .rs-drawer-header"
            );
            const buttons = [...header.querySelectorAll("button")].filter(
                (b) => getComputedStyle(b).display !== "none"
            );
            return buttons.every((b) => {
                const r = b.getBoundingClientRect();
                return (
                    r.left >= 0 &&
                    r.right <= innerWidth &&
                    r.bottom <= innerHeight
                );
            });
        });
        check(
            "very narrow short viewport wraps required controls without losing access or iframe state",
            narrow &&
                (await page
                    .getByRole("button", {
                        name: "Open in Agent Workspace",
                        exact: true
                    })
                    .isVisible()) &&
                (await page
                    .getByRole("button", { name: "+ New Chat", exact: true })
                    .isVisible()) &&
                (await responsiveNode.evaluate((el) => el.isConnected))
        );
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
                name: "Resume conversation",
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
            await savedLink(frame(), "Qualification dataset");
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
