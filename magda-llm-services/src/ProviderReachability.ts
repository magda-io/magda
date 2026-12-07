import net from "node:net";

/**
 * What a user sees when a model's server can't be reached (#4027), e.g. a
 * self-hosted model whose machine is off.
 */
export const MODEL_UNAVAILABLE_MESSAGE =
    "The model service is not available now. Please try again later.";

export interface ProviderEndpoint {
    host: string;
    port: number;
}

/**
 * Parses `MODEL_PROVIDER_ENDPOINTS`: a JSON object from a model alias to its
 * provider's base URL (the bundled LiteLLM route's `api_base`). Unset or empty
 * means no model is checked.
 */
export function parseProviderEndpoints(
    value: string | undefined
): Map<string, ProviderEndpoint> {
    const endpoints = new Map<string, ProviderEndpoint>();
    if (!value?.trim()) return endpoints;
    let parsed: unknown;
    try {
        parsed = JSON.parse(value);
    } catch {
        parsed = undefined;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error(
            "MODEL_PROVIDER_ENDPOINTS must be a JSON object from model alias to base URL"
        );
    }
    for (const [alias, url] of Object.entries(parsed)) {
        let parsedUrl: URL | undefined;
        try {
            parsedUrl = typeof url === "string" ? new URL(url) : undefined;
        } catch {
            parsedUrl = undefined;
        }
        if (
            !parsedUrl ||
            !["http:", "https:"].includes(parsedUrl.protocol) ||
            !parsedUrl.hostname
        ) {
            throw new Error(
                `MODEL_PROVIDER_ENDPOINTS.${alias} must be an http(s) URL`
            );
        }
        endpoints.set(alias, {
            host: parsedUrl.hostname.replace(/^\[|\]$/g, ""),
            port: Number(
                parsedUrl.port || (parsedUrl.protocol === "https:" ? 443 : 80)
            )
        });
    }
    return endpoints;
}

function integerSeconds(
    env: Record<string, string | undefined>,
    name: string,
    fallback: number,
    min: number,
    max: number
): number {
    const raw = env[name];
    if (raw === undefined || raw.trim() === "") return fallback;
    const seconds = Number(raw);
    if (!Number.isInteger(seconds) || seconds < min || seconds > max) {
        throw new Error(`${name} must be an integer from ${min} to ${max}`);
    }
    return seconds;
}

/**
 * Parses the check's timings (`llm-services.providerCheck`):
 * `PROVIDER_CHECK_CONNECT_TIMEOUT_SECONDS` (1 to 60, default 3),
 * `PROVIDER_CHECK_REACHABLE_CACHE_SECONDS` and
 * `PROVIDER_CHECK_UNREACHABLE_CACHE_SECONDS` (0 to 3600, default 5; 0 checks
 * every request).
 */
export function parseProviderCheckOptions(
    env: Record<string, string | undefined>
): Required<ProviderReachabilityOptions> {
    return {
        connectTimeoutMs:
            integerSeconds(
                env,
                "PROVIDER_CHECK_CONNECT_TIMEOUT_SECONDS",
                3,
                1,
                60
            ) * 1000,
        upTtlMs:
            integerSeconds(
                env,
                "PROVIDER_CHECK_REACHABLE_CACHE_SECONDS",
                5,
                0,
                3600
            ) * 1000,
        downTtlMs:
            integerSeconds(
                env,
                "PROVIDER_CHECK_UNREACHABLE_CACHE_SECONDS",
                5,
                0,
                3600
            ) * 1000
    };
}

export interface ProviderReachabilityOptions {
    /** How long a connection attempt may take (default 3 seconds). */
    connectTimeoutMs?: number;
    /**
     * How long a successful check is trusted (default 5 seconds): requests in
     * that time after the server stops still take LiteLLM's slow failure.
     */
    upTtlMs?: number;
    /** How long a failed check is trusted (default 5 seconds). */
    downTtlMs?: number;
}

/**
 * Checks, before a request is forwarded, that its model's provider accepts a
 * TCP connection. Without it, a request to a server that is off fails only
 * after LiteLLM's retries and connection timeouts (minutes), with a message
 * that doesn't say what happened (#4027). A connection shows the server is
 * reachable, not that the model is ready: a server that answers with errors
 * still gets LiteLLM's. Results are cached briefly, so a reachable server
 * costs one connection per `upTtlMs`, and concurrent requests share a check.
 */
export default class ProviderReachability {
    private readonly results = new Map<
        string,
        { reachable: boolean; until: number }
    >();
    private readonly pending = new Map<string, Promise<boolean>>();
    private readonly connectTimeoutMs: number;
    private readonly upTtlMs: number;
    private readonly downTtlMs: number;

    constructor(
        private readonly endpoints: Map<string, ProviderEndpoint>,
        options: ProviderReachabilityOptions = {}
    ) {
        this.connectTimeoutMs = options.connectTimeoutMs ?? 3000;
        this.upTtlMs = options.upTtlMs ?? 5000;
        this.downTtlMs = options.downTtlMs ?? 5000;
    }

    /**
     * Whether the model's provider accepts connections; `undefined` for a
     * model without a known endpoint (e.g. a hosted provider).
     */
    async isReachable(alias: string): Promise<boolean | undefined> {
        const endpoint = this.endpoints.get(alias);
        if (!endpoint) return undefined;
        const key = `${endpoint.host}:${endpoint.port}`;
        const cached = this.results.get(key);
        if (cached && cached.until > Date.now()) return cached.reachable;
        let check = this.pending.get(key);
        if (!check) {
            check = this.connect(endpoint).then((reachable) => {
                this.results.set(key, {
                    reachable,
                    until:
                        Date.now() + (reachable ? this.upTtlMs : this.downTtlMs)
                });
                this.pending.delete(key);
                if (!reachable) {
                    console.warn(
                        JSON.stringify({
                            event: "llm-provider-unreachable",
                            model: alias,
                            endpoint: key
                        })
                    );
                }
                return reachable;
            });
            this.pending.set(key, check);
        }
        return check;
    }

    private connect({ host, port }: ProviderEndpoint): Promise<boolean> {
        return new Promise((resolve) => {
            const socket = net.connect({ host, port });
            const done = (reachable: boolean) => {
                socket.removeAllListeners();
                socket.on("error", () => undefined);
                socket.destroy();
                resolve(reachable);
            };
            socket.setTimeout(this.connectTimeoutMs, () => done(false));
            socket.once("connect", () => done(true));
            socket.once("error", () => done(false));
        });
    }
}
