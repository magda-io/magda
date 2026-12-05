interface SessionStatusEvent {
    agentId: string;
    running: boolean;
}

type ActivityOwner = string | symbol;

export interface ActivitySnapshotToken {
    epoch: number;
    sequence: number;
}

/**
 * Status messages are a few hundred bytes. Larger messages (such as the
 * session history the UI loads when it opens a long session, which DSH sends
 * as one frame of several MB) are skipped as they stream past, never buffered.
 */
export const MAX_INSPECTED_MESSAGE_BYTES = 64 * 1024;

interface FrameState {
    final: boolean;
    opcode: number;
    mask: Buffer | undefined;
    remaining: number;
    offset: number;
    keep: boolean;
}

/**
 * Parses Host-to-browser WebSocket frames and reports DSH's
 * `api-session/status` forwarded events. Control frames and messages larger
 * than `MAX_INSPECTED_MESSAGE_BYTES` are skipped without being buffered, so
 * observation continues for the life of the connection with bounded memory.
 */
export class DshSessionStatusFrameParser {
    private header = Buffer.alloc(0);
    private frame: FrameState | undefined;
    // An open (possibly fragmented) data message. `message` holds its payload
    // while it is still a candidate for inspection; undefined means skipped.
    private messageOpen = false;
    private message: Buffer[] | undefined;
    private messageBytes = 0;
    private observing = true;

    constructor(
        private readonly onStatus: (event: SessionStatusEvent) => void,
        private readonly onStop: (reason: string) => void = () => undefined
    ) {}

    push(chunk: Buffer) {
        let consumed = 0;
        while (this.observing && consumed < chunk.length) {
            consumed += this.frame
                ? this.readPayload(chunk.subarray(consumed))
                : this.readHeader(chunk.subarray(consumed));
        }
    }

    private headerLength(): number {
        if (this.header.length < 2) return 2;
        const length = this.header[1] & 0x7f;
        const masked = (this.header[1] & 0x80) !== 0;
        return (
            (length === 126 ? 4 : length === 127 ? 10 : 2) + (masked ? 4 : 0)
        );
    }

    private readHeader(data: Buffer): number {
        let consumed = 0;
        while (consumed < data.length) {
            const take = Math.min(
                this.headerLength() - this.header.length,
                data.length - consumed
            );
            this.header = Buffer.concat([
                this.header,
                data.subarray(consumed, consumed + take)
            ]);
            consumed += take;
            if (
                this.header.length >= 2 &&
                this.header.length === this.headerLength()
            ) {
                this.startFrame();
                break;
            }
        }
        return consumed;
    }

    private startFrame() {
        const header = this.header;
        this.header = Buffer.alloc(0);
        const final = (header[0] & 0x80) !== 0;
        const compressed = (header[0] & 0x40) !== 0;
        const opcode = header[0] & 0x0f;
        const masked = (header[1] & 0x80) !== 0;
        let payloadLength = header[1] & 0x7f;
        let offset = 2;
        if (payloadLength === 126) {
            payloadLength = header.readUInt16BE(2);
            offset = 4;
        } else if (payloadLength === 127) {
            const length = header.readBigUInt64BE(2);
            if (length > BigInt(Number.MAX_SAFE_INTEGER)) {
                this.stop(`frame length ${length} is not a safe integer`);
                return;
            }
            payloadLength = Number(length);
            offset = 10;
        }

        if (opcode === 0x1 || opcode === 0x2) {
            // Only uncompressed text messages can carry a status event.
            this.messageOpen = !final;
            this.message = opcode === 0x1 && !compressed ? [] : undefined;
            this.messageBytes = 0;
        } else if (opcode === 0x0 && !this.messageOpen) {
            this.message = undefined;
        } else if (opcode === 0x0 && final) {
            this.messageOpen = false;
        }
        const data = opcode < 0x8;
        if (
            data &&
            this.message &&
            this.messageBytes + payloadLength > MAX_INSPECTED_MESSAGE_BYTES
        ) {
            this.message = undefined;
        }

        this.frame = {
            final,
            opcode,
            mask: masked ? header.subarray(offset, offset + 4) : undefined,
            remaining: payloadLength,
            offset: 0,
            keep: data && this.message !== undefined
        };
        if (!payloadLength) this.finishFrame();
    }

    private readPayload(data: Buffer): number {
        const frame = this.frame!;
        const take = Math.min(frame.remaining, data.length);
        if (frame.keep) {
            const part = Buffer.from(data.subarray(0, take));
            if (frame.mask) {
                for (let index = 0; index < part.length; index += 1) {
                    part[index] ^= frame.mask[(frame.offset + index) % 4];
                }
            }
            this.message!.push(part);
            this.messageBytes += take;
        }
        frame.offset += take;
        frame.remaining -= take;
        if (!frame.remaining) this.finishFrame();
        return take;
    }

    private finishFrame() {
        const frame = this.frame!;
        this.frame = undefined;
        if (frame.opcode >= 0x8 || !frame.final) return;
        const message = this.message;
        this.message = undefined;
        this.messageBytes = 0;
        if (message) this.inspectText(Buffer.concat(message));
    }

    private stop(reason: string) {
        this.observing = false;
        this.header = Buffer.alloc(0);
        this.frame = undefined;
        this.message = undefined;
        this.onStop(reason);
    }

    private inspectText(payload: Buffer) {
        try {
            const frame = JSON.parse(payload.toString("utf8")) as {
                type?: unknown;
                value?: {
                    type?: unknown;
                    event?: unknown;
                    args?: unknown;
                };
            };
            const event = frame.value;
            if (
                frame.type !== "item" ||
                event?.type !== "emit" ||
                event.event !== "api-session/status" ||
                !Array.isArray(event.args) ||
                typeof event.args[0] !== "string" ||
                typeof event.args[1] !== "boolean"
            ) {
                return;
            }
            this.onStatus({
                agentId: event.args[0],
                running: event.args[1]
            });
        } catch {
            // DSH validates its own protocol. The proxy only observes known frames.
        }
    }
}

/** Keeps active foreground turns renewed without counting idle WebSocket pings. */
export class ForegroundActivityTracker {
    private readonly agents = new Map<
        string,
        Map<string, Set<ActivityOwner>>
    >();
    private readonly timers = new Map<string, ReturnType<typeof setInterval>>();
    private readonly connections = new Map<string, Set<ActivityOwner>>();
    private readonly snapshotEpochs = new Map<string, number>();
    private readonly snapshotSequences = new Map<string, number>();
    private readonly pendingSnapshotSequences = new Map<string, Set<number>>();
    private readonly deferredSnapshots = new Map<
        string,
        Map<number, { runningAgentIds: Set<string>; owner: ActivityOwner }>
    >();
    private readonly appliedSnapshotSequences = new Map<string, number>();
    private readonly disconnectTimers = new Map<
        ActivityOwner,
        ReturnType<typeof setTimeout>
    >();

    constructor(
        private readonly renew: (userId: string, at: Date) => Promise<void>,
        private readonly intervalMs: number,
        private readonly now: () => Date = () => new Date(),
        private readonly disconnectGraceMs = Math.max(intervalMs * 2, 30_000),
        private readonly log: (message: string) => void = () => undefined
    ) {}

    private invalidateSnapshots(userId: string) {
        this.snapshotEpochs.set(
            userId,
            (this.snapshotEpochs.get(userId) || 0) + 1
        );
        this.snapshotSequences.delete(userId);
        this.pendingSnapshotSequences.delete(userId);
        this.deferredSnapshots.delete(userId);
        this.appliedSnapshotSequences.delete(userId);
    }

    beginSnapshot(userId: string): ActivitySnapshotToken | undefined {
        if (!this.connections.get(userId)?.size) return undefined;
        const sequence = (this.snapshotSequences.get(userId) || 0) + 1;
        this.snapshotSequences.set(userId, sequence);
        const pending =
            this.pendingSnapshotSequences.get(userId) || new Set<number>();
        pending.add(sequence);
        this.pendingSnapshotSequences.set(userId, pending);
        return {
            epoch: this.snapshotEpochs.get(userId) || 0,
            sequence
        };
    }

    connect(userId: string, owner: ActivityOwner) {
        const owners = this.connections.get(userId) || new Set<ActivityOwner>();
        const wasDisconnected = owners.size === 0;
        owners.add(owner);
        this.connections.set(userId, owners);
        // A zero-to-live transition starts a new browser transport epoch.
        // Churn in another socket must not invalidate a surviving baseline.
        if (wasDisconnected) this.invalidateSnapshots(userId);
    }

    status(
        userId: string,
        agentId: string,
        running: boolean,
        owner: ActivityOwner = "event"
    ) {
        // Remote status is newer, authoritative evidence. Do not allow an HTTP
        // snapshot that started before it to overwrite this transition.
        this.invalidateSnapshots(userId);
        if (!running) {
            // A settled status is authoritative and broadcast to every client.
            if (this.agents.get(userId)?.has(agentId)) {
                this.log(
                    `Foreground activity: session ${agentId} of user ${userId} settled`
                );
            }
            this.removeAgent(userId, agentId);
            void this.persist(userId);
            return;
        }

        const agents = this.agents.get(userId) || new Map();
        if (!agents.has(agentId)) {
            this.log(
                `Foreground activity: session ${agentId} of user ${userId} is running`
            );
        }
        const owners = agents.get(agentId) || new Set<ActivityOwner>();
        owners.add(owner);
        agents.set(agentId, owners);
        this.agents.set(userId, agents);
        void this.persist(userId);
        this.ensureTimer(userId);
    }

    private completeSnapshot(
        userId: string,
        token: ActivitySnapshotToken | undefined
    ) {
        if (!token || token.epoch !== (this.snapshotEpochs.get(userId) || 0)) {
            return false;
        }
        const pending = this.pendingSnapshotSequences.get(userId);
        if (!pending?.delete(token.sequence)) return false;
        if (!pending.size) this.pendingSnapshotSequences.delete(userId);
        return true;
    }

    cancelSnapshot(userId: string, token: ActivitySnapshotToken | undefined) {
        if (this.completeSnapshot(userId, token)) {
            this.flushDeferredSnapshots(userId);
        }
    }

    replaceSnapshot(
        userId: string,
        runningAgentIds: Iterable<string>,
        token: ActivitySnapshotToken | undefined,
        owner: ActivityOwner = "session-list"
    ) {
        // An HTTP session/list response is only supporting evidence for the
        // exact live browser-connection epoch in which its request began.
        // Successful older responses wait for all newer requests: a newer
        // success supersedes them, while cancellation releases the newest
        // remaining successful baseline.
        const running = new Set(runningAgentIds);
        const ignored = !token
            ? "no browser was connected when it was requested"
            : !this.completeSnapshot(userId, token)
            ? "a newer session list or status event superseded it"
            : !this.connections.get(userId)?.size
            ? "no browser is connected"
            : undefined;
        if (ignored || !token) {
            if (running.size) {
                this.log(
                    `Foreground activity: ignored a session list for user ${userId} (running: ${[
                        ...running
                    ].join(", ")}): ${ignored}`
                );
            }
            return;
        }
        if (token.sequence > (this.appliedSnapshotSequences.get(userId) || 0)) {
            const deferred = this.deferredSnapshots.get(userId) || new Map();
            deferred.set(token.sequence, { runningAgentIds: running, owner });
            this.deferredSnapshots.set(userId, deferred);
        }
        this.flushDeferredSnapshots(userId);
    }

    private flushDeferredSnapshots(userId: string) {
        if (!this.connections.get(userId)?.size) return;
        const deferred = this.deferredSnapshots.get(userId);
        if (!deferred?.size) return;
        const applied = this.appliedSnapshotSequences.get(userId) || 0;
        for (const sequence of deferred.keys()) {
            if (sequence <= applied) deferred.delete(sequence);
        }
        if (!deferred.size) {
            this.deferredSnapshots.delete(userId);
            return;
        }

        const sequence = Math.max(...deferred.keys());
        const pending = this.pendingSnapshotSequences.get(userId);
        if (pending && [...pending].some((value) => value > sequence)) return;

        const snapshot = deferred.get(sequence)!;
        this.appliedSnapshotSequences.set(userId, sequence);
        for (const value of deferred.keys()) {
            if (value <= sequence) deferred.delete(value);
        }
        if (!deferred.size) this.deferredSnapshots.delete(userId);
        this.applySnapshot(userId, snapshot.runningAgentIds, snapshot.owner);
    }

    private applySnapshot(
        userId: string,
        running: Set<string>,
        owner: ActivityOwner
    ) {
        const agents = this.agents.get(userId) || new Map();
        const before = [...agents.keys()].sort().join(", ");
        for (const [agentId, owners] of agents) {
            if (running.has(agentId)) owners.add(owner);
            else agents.delete(agentId);
        }
        const after = [...running].sort().join(", ");
        if (before !== after) {
            this.log(
                `Foreground activity: session list for user ${userId} replaced running sessions [${before}] with [${after}]`
            );
        }
        for (const agentId of running) {
            const owners = agents.get(agentId) || new Set<ActivityOwner>();
            owners.add(owner);
            agents.set(agentId, owners);
        }
        if (agents.size) {
            this.agents.set(userId, agents);
            void this.persist(userId);
            this.ensureTimer(userId);
        } else {
            this.agents.delete(userId);
            this.stopTimer(userId);
        }
    }

    renewActive(userId: string) {
        const agents = this.agents.get(userId);
        if (!agents?.size) return;
        this.log(
            `Foreground activity: renewing user ${userId} for running sessions ${[
                ...agents.keys()
            ].join(", ")}`
        );
        void this.persist(userId);
    }

    disconnect(userId: string, owner: ActivityOwner) {
        if (this.disconnectTimers.has(owner)) return;

        // Stop accepting HTTP snapshots for this transport immediately. The
        // activity owner itself remains during the grace period to bridge a
        // normal WebSocket reconnect.
        const connections = this.connections.get(userId);
        connections?.delete(owner);
        if (connections && !connections.size) {
            this.connections.delete(userId);
            // Only the live-to-zero boundary invalidates all in-flight
            // baselines. Other sockets can continue to support snapshots.
            this.invalidateSnapshots(userId);
        }

        const timer = setTimeout(() => {
            this.disconnectTimers.delete(owner);
            const agents = this.agents.get(userId);
            if (!agents) return;
            const hasConnection = Boolean(this.connections.get(userId)?.size);
            const dropped: string[] = [];
            for (const [agentId, owners] of agents) {
                owners.delete(owner);
                // A session/list baseline is trustworthy only while at least
                // one browser transport remains connected.
                if (!hasConnection) owners.delete("session-list");
                if (!owners.size) {
                    agents.delete(agentId);
                    dropped.push(agentId);
                }
            }
            if (dropped.length) {
                const reason = hasConnection
                    ? "the browser connection that reported them closed, and no connected browser has reported them running"
                    : "no browser connection remains";
                const remaining = agents.size
                    ? ""
                    : "; no tracked running sessions remain";
                this.log(
                    `Foreground activity: stopped renewing sessions ${dropped.join(
                        ", "
                    )} of user ${userId}: ${reason}${remaining}`
                );
            }
            if (!agents.size) {
                this.agents.delete(userId);
                this.stopTimer(userId);
            }
        }, this.disconnectGraceMs);
        timer.unref?.();
        this.disconnectTimers.set(owner, timer);
    }

    close() {
        for (const userId of this.timers.keys()) this.stopTimer(userId);
        for (const timer of this.disconnectTimers.values()) clearTimeout(timer);
        this.disconnectTimers.clear();
        this.connections.clear();
        this.snapshotEpochs.clear();
        this.snapshotSequences.clear();
        this.pendingSnapshotSequences.clear();
        this.deferredSnapshots.clear();
        this.appliedSnapshotSequences.clear();
        this.agents.clear();
    }

    private removeAgent(userId: string, agentId: string) {
        const agents = this.agents.get(userId);
        if (!agents) return;
        agents.delete(agentId);
        if (!agents.size) {
            this.agents.delete(userId);
            this.stopTimer(userId);
        }
    }

    private ensureTimer(userId: string) {
        if (this.timers.has(userId)) return;
        const timer = setInterval(
            () => this.renewActive(userId),
            this.intervalMs
        );
        timer.unref?.();
        this.timers.set(userId, timer);
    }

    private persist(userId: string) {
        return this.renew(userId, this.now()).catch((error) =>
            console.error("Could not persist foreground activity", error)
        );
    }

    private stopTimer(userId: string) {
        const timer = this.timers.get(userId);
        if (timer) clearInterval(timer);
        this.timers.delete(userId);
    }
}

/** Extract authoritative running session IDs from a DSH Remote RPC response. */
export function runningSessionIds(value: unknown): string[] {
    const found = new Set<string>();
    const visit = (candidate: unknown) => {
        if (Array.isArray(candidate)) {
            candidate.forEach(visit);
            return;
        }
        if (!candidate || typeof candidate !== "object") return;
        const record = candidate as Record<string, unknown>;
        if (typeof record.sessionId === "string" && record.running === true) {
            found.add(record.sessionId);
        }
        Object.values(record).forEach(visit);
    };
    visit(value);
    return [...found];
}
