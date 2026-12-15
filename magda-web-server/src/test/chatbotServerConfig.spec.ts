import { expect } from "chai";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

async function unusedPort(): Promise<number> {
    const probe = createServer();
    probe.listen(0, "127.0.0.1");
    await once(probe, "listening");
    const address = probe.address();
    if (!address || typeof address === "string") {
        throw new Error("Expected an ephemeral TCP port");
    }
    const port = address.port;
    await new Promise<void>((resolve, reject) =>
        probe.close((error) => (error ? reject(error) : resolve()))
    );
    return port;
}

describe("chatbot public server-config seam", function () {
    this.timeout(20000);

    for (const mode of ["default", "legacy", "agent", "master-off"]) {
        it(`serves the ${mode} selector through existing /server-config.js`, async () => {
            const port = await unusedPort();
            const args = [
                "--import",
                "tsx/esm",
                fileURLToPath(new URL("../index.ts", import.meta.url)),
                `--listenPort=${port}`,
                "--baseExternalUrl=http://localhost/",
                "--enableCrawlerViews=false"
            ];
            if (mode !== "default") {
                args.push(`--enableChatbot=${mode !== "master-off"}`);
            }
            if (mode === "agent" || mode === "master-off") {
                args.push("--useAgentWorkspaceForChatbot=true");
            }
            if (mode === "agent") {
                args.push('--featureFlags={"agentWorkspace":true}');
            }
            const child = spawn(process.execPath, args, {
                stdio: ["ignore", "pipe", "pipe"],
                timeout: 10000,
                killSignal: "SIGKILL"
            });
            let output = "";
            let errors = "";
            child.stderr.on("data", (data) => (errors += data.toString()));
            const closed = once(child, "close");
            try {
                await new Promise<void>((resolve, reject) => {
                    child.stdout.on("data", (data) => {
                        output += data.toString();
                        if (output.includes(`Listening on port ${port}`)) {
                            resolve();
                        }
                    });
                    child.on("error", reject);
                    child.on("exit", (code) =>
                        reject(new Error(`Server exited ${code}: ${errors}`))
                    );
                });
                const response = await fetch(
                    `http://127.0.0.1:${port}/server-config.js`
                );
                expect(response.status).to.equal(200);
                expect(response.headers.get("content-type")).to.contain(
                    "application/javascript"
                );
                const body = await response.text();
                const config = JSON.parse(
                    body
                        .replace(/^window\.magda_server_config = /, "")
                        .replace(/;$/, "")
                );
                expect(config.enableChatbot).to.equal(
                    mode === "legacy" || mode === "agent"
                );
                expect(config.useAgentWorkspaceForChatbot).to.equal(
                    mode === "agent" || mode === "master-off"
                );
                expect(config.showChatbotSignInButton).to.equal(true);
                expect(config.llmExtensionId).to.equal(
                    "ljadmjdilnpmlhopijgimonfackfngmi"
                );
            } finally {
                child.kill("SIGTERM");
                await closed;
            }
        });
    }

    it("rejects an invalid non-Helm config before opening a listener", async () => {
        const child = spawn(
            process.execPath,
            [
                "--import",
                "tsx/esm",
                fileURLToPath(new URL("../index.ts", import.meta.url)),
                "--baseExternalUrl=http://localhost/",
                "--listenPort=0",
                "--enableChatbot=true",
                "--useAgentWorkspaceForChatbot=true"
            ],
            {
                stdio: ["ignore", "pipe", "pipe"],
                timeout: 10000,
                killSignal: "SIGKILL"
            }
        );
        let output = "";
        let errors = "";
        child.stdout.on("data", (data) => (output += data.toString()));
        child.stderr.on("data", (data) => (errors += data.toString()));
        try {
            const [code] = await once(child, "close");
            expect(code).to.not.equal(0);
            expect(errors).to.contain("Invalid chatbot configuration");
            expect(errors).to.contain(
                "require featureFlags.agentWorkspace=true"
            );
            expect(output).to.not.contain("Listening on port");
        } finally {
            child.kill("SIGTERM");
        }
    });
});
