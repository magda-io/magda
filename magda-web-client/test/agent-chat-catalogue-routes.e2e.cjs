/* Opt-in real-browser regression for catalogue detail routes. Uses an existing
 * authorised account and readable dataset/distribution; never writes catalogue
 * data or submits a model turn. Deliberate opening may start/resume the workspace.
 * Source/origin-validated bridge probes exercise committed context/navigation,
 * not model inference or generated Markdown rendering (covered separately).
 * Use the same MAGDA_E2E_* / Playwright overrides as agent-chat.e2e.cjs.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.MAGDA_PLAYWRIGHT_MODULE ||
    "playwright");
const base = new URL(process.env.MAGDA_E2E_URL).toString().replace(/\/$/, "");
const output =
    process.env.MAGDA_E2E_OUTPUT ||
    path.resolve(".qualification/chat-catalogue-routes");
const checks = [];
function check(name, condition, detail) {
    assert.ok(condition, `${name}: ${detail || ""}`);
    checks.push({ name, passed: true });
    console.log(`PASS ${name}`);
}
(async () => {
    fs.mkdirSync(output, { recursive: true });
    const browser = await chromium.launch({
        ...(process.env.MAGDA_BROWSER_EXECUTABLE
            ? { executablePath: process.env.MAGDA_BROWSER_EXECUTABLE }
            : {})
    });
    const page = await browser.newPage({
        ignoreHTTPSErrors: true,
        viewport: { width: 1280, height: 900 }
    });
    page.setDefaultTimeout(45000);
    const writes = [];
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error).slice(0, 2000)));
    page.on("request", (request) => {
        if (
            request.method() !== "GET" &&
            /\/api\/v0\/agent\/session(?:$|\/)/.test(
                new URL(request.url()).pathname
            )
        )
            writes.push(
                `${request.method()} ${new URL(request.url()).pathname}`
            );
    });
    const launcher = () =>
        page.getByRole("button", { name: "Chat to Magda", exact: true });
    const frame = () => page.frameLocator('iframe[title="Chat to Magda"]');
    const snapshot = (name) =>
        page.screenshot({ path: path.join(output, name) });
    const contextProbe = () =>
        frame()
            .locator("body")
            .evaluate(
                () =>
                    new Promise((resolve, reject) => {
                        const nonce = new URLSearchParams(location.search).get(
                            "bridge"
                        );
                        const sessionId = document
                            .querySelector("[data-conversation-session]")
                            ?.getAttribute("data-conversation-session");
                        if (!sessionId)
                            return reject(
                                new Error(
                                    "Native selected session is not ready"
                                )
                            );
                        const requestId = `route-probe-${crypto.randomUUID()}`;
                        const timer = setTimeout(() => {
                            window.removeEventListener("message", receive);
                            reject(
                                new Error("Committed context probe timed out")
                            );
                        }, 10000);
                        function receive(event) {
                            const data = event.data;
                            if (
                                event.source !== window.parent ||
                                event.origin !== location.origin ||
                                data?.channel !== "magda-agent-workspace" ||
                                data.version !== 1 ||
                                data.nonce !== nonce ||
                                data.type !== "context" ||
                                data.requestId !== requestId
                            )
                                return;
                            clearTimeout(timer);
                            window.removeEventListener("message", receive);
                            resolve(data.context);
                        }
                        window.addEventListener("message", receive);
                        window.parent.postMessage(
                            {
                                channel: "magda-agent-workspace",
                                version: 1,
                                nonce,
                                type: "request-context",
                                requestId,
                                sessionId
                            },
                            location.origin
                        );
                    })
            );
    const navigateProbe = (route) =>
        frame()
            .locator("body")
            .evaluate((_, route) => {
                window.parent.postMessage(
                    {
                        channel: "magda-agent-workspace",
                        version: 1,
                        nonce: new URLSearchParams(location.search).get(
                            "bridge"
                        ),
                        type: "navigate-catalogue",
                        path: route,
                        sessionId: document
                            .querySelector("[data-conversation-session]")
                            .getAttribute("data-conversation-session")
                    },
                    location.origin
                );
            }, route);
    const open = async () => {
        await launcher().click();
        await frame()
            .locator('[contenteditable="true"]')
            .waitFor({ timeout: 120000 });
        await page.waitForFunction(() =>
            [
                ...document.querySelectorAll(".magda-agent-chat-toolbar button")
            ].some(
                (button) =>
                    button.textContent.trim() === "+ New Chat" &&
                    !button.disabled
            )
        );
    };
    const close = async () => {
        await page
            .locator('.magda-agent-chat-drawer button[aria-label="Close"]')
            .click();
        const iframe = page.locator('iframe[title="Chat to Magda"]');
        const confirmation = page.getByRole("button", {
            name: "Close chat",
            exact: true
        });
        await Promise.race([
            iframe.waitFor({ state: "detached" }),
            confirmation.waitFor()
        ]);
        if (await confirmation.isVisible()) await confirmation.click();
        await iframe.waitFor({ state: "detached" });
        await launcher().waitFor();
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
        await page
            .getByRole("link", { name: "Sign Out", exact: true })
            .waitFor();
        const fixture = await page.evaluate(async () => {
            const response = await fetch("/api/v0/search/datasets?limit=20");
            if (!response.ok)
                throw new Error(
                    "Cannot read an existing qualification dataset"
                );
            const dataset = (await response.json()).dataSets.find(
                (dataset) => dataset.distributions?.[0]?.identifier
            );
            if (!dataset)
                throw new Error(
                    "Provide one readable dataset with a distribution; no catalogue fixture will be created"
                );
            return {
                datasetId: dataset.identifier,
                distributionId: dataset.distributions[0].identifier
            };
        });
        const dataset = `/dataset/${encodeURIComponent(fixture.datasetId)}`;
        const distribution = `${dataset}/distribution/${encodeURIComponent(
            fixture.distributionId
        )}`;
        await page.goto(`${base}${dataset}`);
        await page.waitForURL((url) => url.pathname === `${dataset}/details`);
        await launcher().waitFor();
        check(
            "direct dataset URL redirects to details with a visible launcher",
            await launcher().isVisible()
        );
        check(
            "viewing a dataset neither mounts a runtime nor provisions a workspace",
            (await page.locator("iframe").count()) === 0 && writes.length === 0
        );
        await snapshot("dataset-launcher.png");
        await open();
        const welcomeHelp = frame().locator(".magda-dsh-hero-help");
        check(
            "native welcome retains collapsed help and latest dataset-preservation copy",
            (await welcomeHelp
                .locator("details")
                .evaluate((element) => !element.open)) &&
                (await welcomeHelp.textContent()).includes(
                    "Ask the agent to save important results as datasets in Magda before signing out."
                ) &&
                !(await welcomeHelp.textContent()).includes(
                    "Export or download important results"
                )
        );
        const context = await contextProbe();
        check(
            "dataset details supplies canonical dataset context through the live bridge",
            context.datasetId === fixture.datasetId &&
                !context.distributionId &&
                context.pageUrl === `${base}${dataset}`,
            JSON.stringify(context)
        );
        await welcomeHelp.locator("summary").click();
        await snapshot("dataset-chat-latest-welcome.png");
        await welcomeHelp.locator("summary").click();
        const beforeWrites = writes.length;
        const iframe = await page
            .locator('iframe[title="Chat to Magda"]')
            .elementHandle();
        await page.evaluate(() => {
            window.__routeProbeDocument = document.querySelector(
                'iframe[title="Chat to Magda"]'
            ).contentDocument;
        });
        await frame()
            .locator('[contenteditable="true"]')
            .fill("UNSENT_DETAIL_ROUTE_DRAFT");
        await navigateProbe(distribution);
        await page.waitForURL(
            (url) => url.pathname === `${distribution}/details`
        );
        const distributionContext = await contextProbe();
        check(
            "distribution redirect preserves iframe document source and draft",
            (await iframe.evaluate(
                (element) =>
                    element.isConnected &&
                    element.contentDocument === window.__routeProbeDocument
            )) &&
                (
                    await frame()
                        .locator('[contenteditable="true"]')
                        .innerText()
                ).includes("UNSENT_DETAIL_ROUTE_DRAFT")
        );
        check(
            "distribution details supplies canonical dataset and distribution context",
            distributionContext.datasetId === fixture.datasetId &&
                distributionContext.distributionId === fixture.distributionId &&
                distributionContext.pageUrl === `${base}${distribution}`,
            JSON.stringify(distributionContext)
        );
        await frame().locator('[contenteditable="true"]').fill("");
        await navigateProbe(dataset);
        await page.waitForURL((url) => url.pathname === `${dataset}/details`);
        const datasetAgain = await contextProbe();
        check(
            "returning to dataset details clears prior distribution context",
            datasetAgain.datasetId === fixture.datasetId &&
                !datasetAgain.distributionId &&
                datasetAgain.pageUrl === `${base}${dataset}`
        );
        check(
            "detail-route SPA navigation sends no lifecycle mutation or prompt",
            writes.length === beforeWrites &&
                (await frame().locator("[data-chat-turn]").count()) === 0
        );
        await close();
        check(
            "closing on dataset details restores the usable launcher",
            await launcher().isVisible()
        );
        await page.goto(`${base}${distribution}`);
        await page.waitForURL(
            (url) => url.pathname === `${distribution}/details`
        );
        await launcher().waitFor();
        check(
            "direct distribution redirect also keeps the launcher",
            await launcher().isVisible()
        );
        await snapshot("distribution-launcher.png");
        await page.goto(`${base}${distribution}/details?version=0`);
        await launcher().waitFor();
        await open();
        check(
            "historical distribution retains launcher without mislabelling live context",
            (await contextProbe()) === null
        );
        check(
            "qualification submits no native model turn",
            (await frame().locator("[data-chat-turn]").count()) === 0
        );
        await close();
        check(
            "no browser page errors",
            errors.length === 0,
            JSON.stringify(errors)
        );
    } catch (error) {
        await snapshot("failure.png").catch(() => {});
        throw error;
    } finally {
        fs.writeFileSync(
            path.join(output, "results.json"),
            JSON.stringify(
                {
                    checks,
                    lifecycleWrites: writes,
                    pageErrors: errors,
                    evidence:
                        "Real UI and source/origin-validated bridge probes; no submitted model turns or catalogue writes"
                },
                null,
                2
            )
        );
        await browser.close();
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
