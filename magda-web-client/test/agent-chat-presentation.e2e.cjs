/* Opt-in REAL RSuite browser presentation checks with CONTROLLED lifecycle fixtures.
 * This is not backend lifecycle/provisioning or model/inference qualification.
 * ALL /api/v0/agent/session requests are intercepted before login. No intercepted
 * request is forwarded; fixtures never return READY, and runtime access is blocked.
 * No catalogue writes, resets, termination, user creation, prompts or idle-policy edits.
 *
 * MAGDA_E2E_URL=https://... MAGDA_E2E_USERNAME=existing-test-account \
 * MAGDA_E2E_PASSWORD_FILE=/private/password-file MAGDA_E2E_OUTPUT=/tmp/presentation \
 * [MAGDA_PLAYWRIGHT_MODULE=/path/to/playwright] [MAGDA_BROWSER_EXECUTABLE=...] \
 * node test/agent-chat-presentation.e2e.cjs
 * Test-site TLS trust is relaxed for local minikube, not arbitrary production sites.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.MAGDA_PLAYWRIGHT_MODULE ||
    "playwright");
const base = new URL(process.env.MAGDA_E2E_URL).toString().replace(/\/$/, "");
const output =
    process.env.MAGDA_E2E_OUTPUT ||
    path.resolve(".qualification/chat-presentation-browser");
const checks = [];
const cases = [];
const unexpected = [];
const runtimeRequests = [];
const geometry = {};
const accessibilityFindings = [];
const deferred = () => {
    let resolve;
    const promise = new Promise((yes) => {
        resolve = yes;
    });
    return { promise, resolve };
};
const state = (value, message) => ({
    body: { state: value, ...(message ? { message } : {}) }
});
const error = (http, message) => ({ http, body: { message } });
function check(name, condition, detail) {
    assert.ok(condition, `${name}${detail ? `: ${detail}` : ""}`);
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
        serviceWorkers: "block",
        viewport: { width: 1440, height: 900 }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    let active;
    let disposing = false;
    const outstanding = new Set();
    page.on("pageerror", (e) =>
        unexpected.push(`pageerror: ${String(e).slice(0, 1000)}`)
    );
    // Safety tripwire, not a fixture: these checks must never mount the runtime.
    await context.route(
        (url) => /\/api\/v0\/agent\/runtime(?:\/|$)/.test(url.pathname),
        async (route) => {
            runtimeRequests.push(new URL(route.request().url()).pathname);
            await route.abort("blockedbyclient");
        }
    );
    await context.route(
        (url) => /\/api\/v0\/agent\/session(?:\/|$)/.test(url.pathname),
        async (route) => {
            const req = route.request();
            const target = active;
            const method = req.method();
            const pathname = new URL(req.url()).pathname;
            if (!target) {
                unexpected.push(
                    `lifecycle outside fixture: ${method} ${pathname}`
                );
                return route.fulfill({
                    status: 409,
                    json: {
                        message: "No active controlled presentation fixture"
                    }
                });
            }
            const record = { method, pathname };
            target.requests.push(record);
            if (method === "GET") target.readReceived.resolve();
            else target.writeReceived.resolve();
            let spec;
            if (method === "GET") spec = target.get;
            else if (
                method === "POST" &&
                target.allowedPosts.some((suffix) =>
                    pathname.endsWith(`/agent/session${suffix}`)
                )
            )
                spec = target.post;
            else {
                unexpected.push(
                    `blocked unexpected lifecycle method/path: ${method} ${pathname}`
                );
                spec = error(
                    405,
                    "Blocked by controlled presentation qualification"
                );
            }
            try {
                if (typeof spec === "function")
                    spec = await spec(target, record);
                if (!spec)
                    spec = error(
                        500,
                        "Missing controlled presentation response"
                    );
                // Fail closed before fulfillment: a fixture must never attach a live runtime.
                if (spec.body?.state === "READY") {
                    unexpected.push(
                        "Unsafe READY fixture rejected before fulfillment"
                    );
                    spec = state("FAILED", "Unsafe READY fixture was blocked");
                }
                record.response = spec.abort
                    ? "aborted-network-fixture"
                    : spec.http || 200;
                record.state = spec.body?.state;
                if (spec.abort) await route.abort("failed");
                else
                    await route.fulfill({
                        status: spec.http || 200,
                        json: spec.body
                    });
            } catch (e) {
                if (!disposing && active === target)
                    unexpected.push(
                        `fixture route error: ${String(e).slice(0, 1000)}`
                    );
            }
        }
    );
    const dialog = () =>
        page.getByRole("dialog", { name: "Chat to Magda", exact: true });
    const heading = () => dialog().locator(".magda-agent-chat-status h2");
    const close = () =>
        dialog().getByRole("button", { name: "Close", exact: true });
    const launcher = () =>
        page.getByRole("button", { name: "Chat to Magda", exact: true });
    const writes = () => active.requests.filter((r) => r.method !== "GET");
    const newCase = async (name, get, post, allowedPosts = []) => {
        assert.equal(
            await page.locator(".magda-agent-chat-drawer").count(),
            0,
            "Close previous drawer before creating another fixture"
        );
        active = {
            name,
            get,
            post,
            allowedPosts,
            requests: [],
            readReceived: deferred(),
            writeReceived: deferred()
        };
        cases.push(active);
        await launcher().click();
        await dialog().waitFor();
        await active.readReceived.promise;
    };
    const finishCase = async (expectedWrites) => {
        check(
            `${active.name}: exact controlled write count`,
            writes().length === expectedWrites,
            JSON.stringify(writes())
        );
        check(
            `${active.name}: no runtime iframe or access`,
            (await page.locator("iframe").count()) === 0 &&
                runtimeRequests.length === 0
        );
        await close().click();
        await dialog().waitFor({ state: "hidden" });
        await page.waitForFunction(
            () =>
                document.activeElement?.textContent?.trim() === "Chat to Magda"
        );
        check(
            `${active.name}: close restores launcher focus`,
            await launcher().evaluate((el) => el === document.activeElement)
        );
        active = undefined;
    };
    const inspectStatus = async (text, busy, diagnostic) => {
        await heading().filter({ hasText: text }).waitFor();
        assert.equal((await heading().innerText()).trim(), text);
        check(
            `${active.name}: one concise primary heading`,
            (await dialog().locator("h1,h2,h3").count()) === 1 &&
                (await heading().count()) === 1
        );
        const status = dialog().locator(".magda-agent-chat-status");
        const symbols = status.locator(".magda-agent-chat-status-symbol");
        check(
            `${active.name}: progress or status icon is state appropriate`,
            busy
                ? (await symbols.locator(".rs-loader").count()) === 1 &&
                      (await symbols.locator("svg").count()) === 0
                : (await symbols.locator(".rs-loader").count()) === 0 &&
                      (await symbols.locator("svg").count()) === 1
        );
        if (busy) {
            const accent = await symbols
                .locator(".rs-loader-spin")
                .evaluate((el) => ({
                    rotor: getComputedStyle(el, "::after").borderTopColor,
                    theme: getComputedStyle(el)
                        .getPropertyValue("--rs-text-link")
                        .trim()
                }));
            check(
                `${active.name}: native RSuite spinner uses a blue theme accent`,
                /^rgb\(/.test(accent.rotor) &&
                    (() => {
                        const channels = accent.rotor
                            .match(/[\d.]+/g)
                            .map(Number);
                        return (
                            channels[2] > channels[0] &&
                            channels[2] > channels[1]
                        );
                    })(),
                JSON.stringify(accent)
            );
            if (text === "Resuming your conversation…")
                check(
                    `${active.name}: concise saved-conversation restoration wording`,
                    (await status.locator("p").innerText()) ===
                        "Restoring your saved conversations and files."
                );
        }
        check(
            `${active.name}: single accessible live status`,
            (await status.getAttribute("role")) === "status" &&
                (await status.getAttribute("aria-live")) === "polite" &&
                (await status.getAttribute("aria-atomic")) === "true"
        );
        const info = dialog().locator(
            ".magda-agent-chat-workspace-information.rs-message-info"
        );
        await info.waitFor();
        const infoText = await info.innerText();
        check(
            `${active.name}: secondary RSuite information explains useful features pause and durable retention`,
            infoText.includes("About Magda Agent Workspace") &&
                infoText.includes("catalogue page you're viewing") &&
                infoText.includes(
                    "Continue your conversations and access your files"
                ) &&
                infoText.includes("Automatic pause and resume") &&
                infoText.includes("pauses after inactivity") &&
                infoText.includes("Signing out removes") &&
                infoText.includes("conversations and local files") &&
                infoText.includes(
                    "Ask the agent to save important results as datasets in Magda before signing out."
                ) &&
                !/export.{0,20}download|download important results/i.test(
                    infoText
                ) &&
                !/server-side|provider inference|each submitted|unrelated|does not send a prompt/.test(
                    infoText
                ) &&
                (await info.locator(".rs-message-icon").count()) === 1
        );
        check(
            `${active.name}: no permanent context UI`,
            (await dialog().locator(".magda-agent-chat-context").count()) ===
                0 &&
                (await dialog()
                    .getByRole("button", { name: /clear page context/i })
                    .count()) === 0 &&
                !/No live page context shared\./.test(
                    await dialog().innerText()
                )
        );
        check(
            `${active.name}: no fabricated progress or ETA`,
            !/\b\d+\s*%|\bETA\b|\b\d+\s+(?:seconds?|minutes?) remaining\b/i.test(
                await status.innerText()
            )
        );
        if (diagnostic) {
            const alert = dialog()
                .getByRole("alert")
                .filter({ hasText: diagnostic });
            await alert.waitFor();
            check(
                `${active.name}: meaningful diagnostic preserved in RSuite warning/error`,
                await alert.evaluate(
                    (el) =>
                        el.classList.contains("rs-message-error") ||
                        el.classList.contains("rs-message-warning")
                )
            );
        }
    };
    const noRecovery = async () =>
        check(
            `${active.name}: no redundant preparation/recovery action`,
            (await dialog()
                .locator(".magda-agent-chat-recovery button")
                .count()) === 0
        );
    const refresh = async () => {
        const response = page.waitForResponse(
            (r) =>
                r.request().method() === "GET" &&
                /\/api\/v0\/agent\/session$/.test(new URL(r.url()).pathname)
        );
        await page.evaluate(() =>
            document.dispatchEvent(new Event("visibilitychange"))
        );
        await response;
    };
    const capture = async (name) => {
        await dialog().screenshot({ path: path.join(output, `${name}.png`) });
    };
    const save = (extra) =>
        fs.writeFileSync(
            path.join(output, "results.json"),
            JSON.stringify(
                {
                    evidence:
                        "Controlled lifecycle response fixtures in a real RSuite browser UI; NOT backend lifecycle/provisioning/model qualification",
                    lifecycleRequestsForwarded: 0,
                    checks,
                    cases: cases.map(({ name, requests }) => ({
                        name,
                        requests
                    })),
                    runtimeRequests,
                    geometry,
                    accessibilityFindings,
                    unexpected,
                    ...extra
                },
                null,
                2
            )
        );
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
        await page.goto(`${base}/home`);
        await launcher().waitFor();
        check(
            "launcher-only page load makes no lifecycle request or runtime access",
            cases.length === 0 &&
                unexpected.length === 0 &&
                runtimeRequests.length === 0
        );

        const initial = deferred();
        outstanding.add(initial);
        await newCase("checking", () => initial.promise);
        await inspectStatus("Checking your workspace…", true);
        await noRecovery();
        const header = dialog().locator(".rs-drawer-header");
        const controls = [
            dialog().getByRole("button", {
                name: "Open in Agent Workspace",
                exact: true
            }),
            dialog().getByRole("button", { name: "+ New Chat", exact: true }),
            dialog().getByRole("button", { name: "Full screen", exact: true }),
            close()
        ];
        const boxes = await Promise.all(
            controls.map((control) => control.boundingBox())
        );
        check(
            "desktop compact header keeps three actions and Close in one row",
            boxes.every(Boolean) &&
                Math.max(...boxes.map((box) => box.y)) -
                    Math.min(...boxes.map((box) => box.y)) <=
                    4 &&
                boxes
                    .slice(0, -1)
                    .every((box, i) => box.x + box.width <= boxes[i + 1].x + 1)
        );
        check(
            "header is visually titleless but actual dialog has an accessible name",
            (await header.locator("h1,h2,h3,.rs-drawer-title").count()) === 0 &&
                (await dialog().getAttribute("aria-labelledby")) !== null &&
                (await header
                    .locator(".magda-agent-chat-dialog-label")
                    .evaluate(
                        (el) =>
                            el.getBoundingClientRect().width <= 1 &&
                            el.getBoundingClientRect().height <= 1
                    ))
        );
        check(
            "session-dependent header actions remain disabled during preparation",
            (await controls[0].isDisabled()) &&
                (await controls[1].isDisabled()) &&
                (await controls[2].isDisabled()) &&
                (await close().isEnabled())
        );
        geometry.fullscreen = await controls[2].evaluate((el) => {
            const b = el.getBoundingClientRect();
            const s = el.querySelector("svg")?.getBoundingClientRect();
            return {
                button: { width: b.width, height: b.height },
                svg: s ? { width: s.width, height: s.height } : null
            };
        });
        geometry.close = await close().evaluate((el) => {
            const b = el.getBoundingClientRect();
            const s = el.querySelector("svg")?.getBoundingClientRect();
            return {
                button: { width: b.width, height: b.height },
                svg: s ? { width: s.width, height: s.height } : null
            };
        });
        await page.waitForFunction(
            () =>
                document
                    .querySelector(".rs-drawer-wrapper")
                    ?.classList.contains("rs-anim-in") ||
                !document
                    .querySelector(".rs-drawer-wrapper")
                    ?.className.includes("entering")
        );
        await close().focus();
        for (const key of ["Tab", "Shift+Tab", "Tab"]) {
            await page.keyboard.press(key);
            const focus = await dialog().evaluate((el) => ({
                inside: el.contains(document.activeElement),
                active: document.activeElement?.outerHTML.slice(0, 1000),
                hasDocumentFocus: document.hasFocus()
            }));
            if (!focus.inside)
                accessibilityFindings.push({
                    scenario: `checking keyboard ${key}`,
                    ...focus
                });
            else
                check(
                    `checking: keyboard ${key} remains within actual RSuite dialog`,
                    true
                );
        }
        initial.resolve(state("FAILED", "Controlled checking completion"));
        outstanding.delete(initial);
        await heading()
            .filter({ hasText: "Unable to prepare your assistant" })
            .waitFor();
        await finishCase(0);

        const start = deferred();
        outstanding.add(start);
        await newCase("starting", state("ABSENT"), () => start.promise, [""]);
        await active.writeReceived.promise;
        await inspectStatus("Preparing your assistant…", true);
        await noRecovery();
        start.resolve(state("ALLOCATING"));
        outstanding.delete(start);
        active.get = state("ALLOCATING");
        await refresh();
        await inspectStatus("Preparing your assistant…", true);
        active.get = state("BOOTSTRAPPING");
        await refresh();
        await inspectStatus("Preparing your assistant…", true);
        await noRecovery();
        await finishCase(1);

        const resume = deferred();
        outstanding.add(resume);
        await newCase("resuming", state("SUSPENDED"), () => resume.promise, [
            "/resume"
        ]);
        await active.writeReceived.promise;
        await inspectStatus("Resuming your conversation…", true);
        await noRecovery();
        await capture("resuming");
        resume.resolve(state("RESUMING"));
        outstanding.delete(resume);
        active.get = state("RESUMING");
        await refresh();
        await inspectStatus("Resuming your conversation…", true);
        await finishCase(1);

        await newCase("suspending", state("SUSPENDING"));
        await inspectStatus("Pausing your assistant…", true);
        await noRecovery();
        check(
            "suspending is never described as preparing",
            !/preparing your assistant/i.test(
                await dialog().locator(".magda-agent-chat-status").innerText()
            )
        );
        await refresh();
        await capture("suspending");
        await finishCase(0);

        await newCase(
            "initial-suspending-completes",
            state("SUSPENDING"),
            state("RESUMING"),
            ["/resume"]
        );
        await inspectStatus("Pausing your assistant…", true);
        active.get = state("SUSPENDED");
        await refresh();
        await active.writeReceived.promise;
        await inspectStatus("Resuming your conversation…", true);
        active.get = state("RESUMING");
        await refresh();
        await noRecovery();
        await finishCase(1);

        await newCase("deleting", state("DELETING"));
        await inspectStatus("Removing the workspace…", true);
        await noRecovery();
        check(
            "deleting accurately warns of removal without automatic recreation",
            /removing the workspace and its files/.test(
                await dialog().innerText()
            ) &&
                /will not be started automatically/.test(
                    await dialog().innerText()
                )
        );
        await capture("deleting");
        active.get = state("ABSENT");
        await refresh();
        await inspectStatus("Your assistant is not running", false);
        await dialog()
            .getByRole("button", { name: "Start Agent Workspace", exact: true })
            .waitFor();
        check(
            "deleting-to-absent does not automatically recreate",
            writes().length === 0
        );
        await finishCase(0);

        await newCase("paused", state("RESUMING"));
        await heading()
            .filter({ hasText: "Resuming your conversation…" })
            .waitFor();
        active.get = state("SUSPENDED");
        await refresh();
        await inspectStatus("Your assistant is paused", false);
        const resumeLater = dialog().getByRole("button", {
            name: "Resume conversation",
            exact: true
        });
        await resumeLater.waitFor();
        await capture("paused");
        await refresh();
        await launcher().evaluate((el) => el.click());
        await page.setViewportSize({ width: 320, height: 420 });
        await resumeLater.scrollIntoViewIfNeeded();
        const reachable = async (locator) =>
            locator.evaluate((el) => {
                const r = el.getBoundingClientRect();
                const host = el
                    .closest(".rs-drawer-body")
                    .getBoundingClientRect();
                return (
                    r.left >= 0 &&
                    r.right <= innerWidth + 1 &&
                    r.top >= Math.max(0, host.top) - 1 &&
                    r.bottom <= Math.min(innerHeight, host.bottom) + 1
                );
            });
        check(
            "320px short drawer keeps explicit recovery action reachable via host scroll",
            await reachable(resumeLater)
        );
        const info = dialog().locator(
            ".magda-agent-chat-workspace-information"
        );
        await info.scrollIntoViewIfNeeded();
        check(
            "320px short drawer exposes secondary information through host scroll",
            await info.evaluate((el) => {
                const body = el.closest(".rs-drawer-body");
                const r = el.getBoundingClientRect();
                const b = body.getBoundingClientRect();
                return (
                    body.scrollHeight > body.clientHeight &&
                    r.top < b.bottom &&
                    r.bottom > b.top &&
                    body.scrollTop > 0
                );
            })
        );
        await resumeLater.scrollIntoViewIfNeeded();
        await resumeLater.focus();
        await page.keyboard.press("Tab");
        const narrowFocus = await dialog().evaluate((el) => ({
            inside: el.contains(document.activeElement),
            active: document.activeElement?.outerHTML.slice(0, 1000),
            hasDocumentFocus: document.hasFocus()
        }));
        if (!narrowFocus.inside)
            accessibilityFindings.push({
                scenario: "narrow paused Resume keyboard Tab",
                ...narrowFocus
            });
        else
            check("narrow recovery keyboard focus remains inside dialog", true);
        const narrowHeader = await header.boundingBox();
        const narrowClose = await close().boundingBox();
        check(
            "320px header retains visible close without overflow",
            narrowHeader &&
                narrowClose &&
                narrowClose.x >= 0 &&
                narrowClose.x + narrowClose.width <= 321 &&
                narrowClose.y + narrowClose.height <=
                    narrowHeader.y + narrowHeader.height + 1
        );
        await capture("paused-320x420");
        await page.setViewportSize({ width: 1440, height: 900 });
        await finishCase(0);

        for (const [value, title, diagnostic] of [
            [
                "FAILED",
                "Unable to prepare your assistant",
                "Controlled backend preparation failure"
            ],
            [
                "DEGRADED",
                "Your assistant is unavailable",
                "Controlled degraded workspace warning"
            ]
        ]) {
            await newCase(value.toLowerCase(), state(value, diagnostic));
            await inspectStatus(title, false, diagnostic);
            await dialog()
                .getByRole("button", {
                    name: "Check status / Retry",
                    exact: true
                })
                .waitFor();
            await capture(value.toLowerCase());
            active.get = state("SUSPENDED");
            await refresh();
            await heading()
                .filter({ hasText: "Your assistant is paused" })
                .waitFor();
            await finishCase(0);
        }

        for (const [name, spec, diagnostic] of [
            [
                "status-http-error",
                error(503, "Controlled status service unavailable"),
                "Controlled status service unavailable"
            ],
            ["status-network-error", { abort: true }, "Failed to fetch"],
            [
                "status-401",
                error(401, "Controlled sign-in required"),
                "Controlled sign-in required"
            ],
            [
                "status-403",
                error(403, "Controlled workspace access denied"),
                "Controlled workspace access denied"
            ]
        ]) {
            await newCase(name, spec);
            await inspectStatus(
                "Unable to prepare your assistant",
                false,
                diagnostic
            );
            await dialog()
                .getByRole("button", {
                    name: "Check status / Retry",
                    exact: true
                })
                .waitFor();
            active.get = state("SUSPENDED");
            await refresh();
            await heading()
                .filter({ hasText: "Your assistant is paused" })
                .waitFor();
            check(
                `${name}: successful later status does not rearm preparation`,
                writes().length === 0
            );
            await finishCase(0);
        }

        let attempts = 0;
        await newCase(
            "unknown-resume-outcome",
            state("SUSPENDED"),
            () =>
                ++attempts === 1
                    ? error(
                          502,
                          "Controlled lost resume response; outcome unknown"
                      )
                    : state("RESUMING"),
            ["/resume"]
        );
        await inspectStatus(
            "Unable to prepare your assistant",
            false,
            "Controlled lost resume response; outcome unknown"
        );
        check(
            "unknown outcome removes blind Resume/Start and offers GET-first recovery",
            (await dialog()
                .getByRole("button", {
                    name: /^(Resume|Start) Agent Workspace$/
                })
                .count()) === 0 && writes().length === 1
        );
        await capture("unknown-resume-outcome");
        await dialog()
            .getByRole("button", { name: "Check status / Retry", exact: true })
            .click();
        await inspectStatus("Your assistant is paused", false);
        check(
            "Retry reconciles GET without blindly repeating POST",
            writes().length === 1
        );
        active.get = state("RESUMING");
        await dialog()
            .getByRole("button", {
                name: "Resume conversation",
                exact: true
            })
            .click();
        await inspectStatus("Resuming your conversation…", true);
        await refresh();
        await finishCase(2);

        for (const transition of ["SUSPENDING", "DELETING"]) {
            await newCase(
                `retained-${transition.toLowerCase()}-status-error`,
                state(transition)
            );
            await heading()
                .filter({
                    hasText:
                        transition === "SUSPENDING"
                            ? "Pausing your assistant…"
                            : "Removing the workspace…"
                })
                .waitFor();
            active.get = error(
                503,
                `Controlled ${transition} status observation failure`
            );
            await refresh();
            await inspectStatus(
                "Unable to check your workspace",
                false,
                `Controlled ${transition} status observation failure`
            );
            check(
                `${transition} retained state error permits only GET-first recovery`,
                (await dialog()
                    .getByRole("button", {
                        name: /^(Start|Resume) Agent Workspace$/
                    })
                    .count()) === 0 &&
                    (await dialog()
                        .getByRole("button", {
                            name: "Check status / Retry",
                            exact: true
                        })
                        .count()) === 1
            );
            active.get = state("SUSPENDED");
            await dialog()
                .getByRole("button", {
                    name: "Check status / Retry",
                    exact: true
                })
                .click();
            await inspectStatus("Your assistant is paused", false);
            check(
                `${transition} status error invalidates opening intent before later suspension`,
                writes().length === 0
            );
            await finishCase(0);
        }

        check(
            "all controlled scenarios leave backend lifecycle and runtime untouched",
            runtimeRequests.length === 0 && unexpected.length === 0,
            JSON.stringify(unexpected)
        );
        check(
            "fullscreen SVG remains legible within its compact icon button",
            geometry.fullscreen.svg &&
                geometry.fullscreen.svg.width >= 16 &&
                geometry.fullscreen.svg.height >= 16,
            JSON.stringify(geometry.fullscreen)
        );
        check(
            "close SVG remains legible within its compact close button",
            geometry.close.svg &&
                geometry.close.svg.width >= 16 &&
                geometry.close.svg.height >= 16,
            JSON.stringify(geometry.close)
        );
        check(
            "actual RSuite keyboard focus remains trapped in controlled checking state",
            accessibilityFindings.length === 0,
            JSON.stringify(accessibilityFindings)
        );
        save({ passed: true });
    } catch (e) {
        await page
            .screenshot({ path: path.join(output, "failure.png") })
            .catch(() => {});
        save({ passed: false, error: String(e) });
        throw e;
    } finally {
        disposing = true;
        for (const pending of outstanding)
            pending.resolve(state("FAILED", "Controlled fixture disposed"));
        await browser.close();
    }
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
