import { expect } from "chai";
import {
    DshSessionStatusFrameParser,
    ForegroundActivityTracker,
    MAX_INSPECTED_MESSAGE_BYTES,
    runningSessionIds
} from "../webSocketActivity.js";

function textFrame(value: unknown, final = true, opcode = 0x1): Buffer {
    const payload = Buffer.from(JSON.stringify(value));
    const header =
        payload.length < 126
            ? Buffer.from([(final ? 0x80 : 0) | opcode, payload.length])
            : Buffer.from([
                  (final ? 0x80 : 0) | opcode,
                  126,
                  payload.length >> 8,
                  payload.length & 0xff
              ]);
    return Buffer.concat([header, payload]);
}

function statusFrame(agentId: string, running: boolean) {
    return textFrame({
        type: "item",
        streamId: "events",
        value: {
            type: "emit",
            event: "api-session/status",
            args: [agentId, running]
        }
    });
}

function rawFrame(
    payload: Buffer,
    {
        final = true,
        opcode = 0x1,
        rsv1 = false,
        mask = undefined as Buffer | undefined
    } = {}
): Buffer {
    const first = (final ? 0x80 : 0) | (rsv1 ? 0x40 : 0) | opcode;
    const maskBit = mask ? 0x80 : 0;
    let header: Buffer;
    if (payload.length < 126) {
        header = Buffer.from([first, maskBit | payload.length]);
    } else if (payload.length < 0x10000) {
        header = Buffer.alloc(4);
        header[0] = first;
        header[1] = maskBit | 126;
        header.writeUInt16BE(payload.length, 2);
    } else {
        header = Buffer.alloc(10);
        header[0] = first;
        header[1] = maskBit | 127;
        header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    if (!mask) return Buffer.concat([header, payload]);
    const masked = Buffer.from(payload);
    for (let index = 0; index < masked.length; index += 1) {
        masked[index] ^= mask[index % 4];
    }
    return Buffer.concat([header, mask, masked]);
}

function statusPayload(agentId: string, running: boolean) {
    return Buffer.from(
        JSON.stringify({
            type: "item",
            streamId: "events",
            value: {
                type: "emit",
                event: "api-session/status",
                args: [agentId, running]
            }
        })
    );
}

/** A session-history stream item like the one DSH sends for a long session. */
function historyPayload(bytes: number) {
    return Buffer.from(
        JSON.stringify({
            type: "item",
            streamId: "history",
            value: { messages: ["x".repeat(bytes)] }
        })
    );
}

function pushInChunks(
    parser: DshSessionStatusFrameParser,
    data: Buffer,
    size: number
) {
    for (let offset = 0; offset < data.length; offset += size) {
        parser.push(data.subarray(offset, offset + size));
    }
}

describe("DSH foreground activity", () => {
    it("observes running status across split TCP chunks and ignores ping frames", () => {
        const statuses: Array<{ agentId: string; running: boolean }> = [];
        const parser = new DshSessionStatusFrameParser((status) =>
            statuses.push(status)
        );
        const frame = statusFrame("agent-1", true);

        parser.push(Buffer.from([0x89, 0]));
        parser.push(frame.subarray(0, 3));
        parser.push(frame.subarray(3));

        expect(statuses).to.deep.equal([{ agentId: "agent-1", running: true }]);
    });

    it("does not treat ordinary remote stream data as a foreground turn", () => {
        const statuses: unknown[] = [];
        const parser = new DshSessionStatusFrameParser((status) =>
            statuses.push(status)
        );

        parser.push(
            textFrame({
                type: "item",
                streamId: "events",
                value: { type: "ready" }
            })
        );

        expect(statuses).to.deep.equal([]);
    });

    it("keeps observing after a multi-megabyte frame such as a long session's history", () => {
        const statuses: Array<{ agentId: string; running: boolean }> = [];
        const stops: string[] = [];
        const parser = new DshSessionStatusFrameParser(
            (status) => statuses.push(status),
            (reason) => stops.push(reason)
        );

        pushInChunks(
            parser,
            Buffer.concat([
                rawFrame(historyPayload(3 * 1024 * 1024)),
                rawFrame(statusPayload("agent-1", true))
            ]),
            16 * 1024
        );
        parser.push(rawFrame(statusPayload("agent-1", false)));

        expect(statuses).to.deep.equal([
            { agentId: "agent-1", running: true },
            { agentId: "agent-1", running: false }
        ]);
        expect(stops).to.deep.equal([]);
    });

    it("skips an oversized message delivered in one chunk with a status frame behind it", () => {
        const statuses: unknown[] = [];
        const parser = new DshSessionStatusFrameParser((status) =>
            statuses.push(status)
        );

        parser.push(
            Buffer.concat([
                rawFrame(historyPayload(MAX_INSPECTED_MESSAGE_BYTES)),
                rawFrame(statusPayload("agent-1", true))
            ])
        );

        expect(statuses).to.deep.equal([{ agentId: "agent-1", running: true }]);
    });

    it("skips an oversized fragmented message, including interleaved control frames", () => {
        const statuses: unknown[] = [];
        const parser = new DshSessionStatusFrameParser((status) =>
            statuses.push(status)
        );
        const half = Buffer.alloc(MAX_INSPECTED_MESSAGE_BYTES / 2 + 1, 0x61);

        parser.push(rawFrame(half, { final: false }));
        parser.push(rawFrame(Buffer.alloc(0), { opcode: 0x9 }));
        parser.push(rawFrame(half, { final: false, opcode: 0x0 }));
        parser.push(rawFrame(half, { opcode: 0x0 }));
        parser.push(rawFrame(statusPayload("agent-1", true)));

        expect(statuses).to.deep.equal([{ agentId: "agent-1", running: true }]);
    });

    it("observes a fragmented status message with a ping between its fragments", () => {
        const statuses: unknown[] = [];
        const parser = new DshSessionStatusFrameParser((status) =>
            statuses.push(status)
        );
        const payload = statusPayload("agent-1", true);

        parser.push(rawFrame(payload.subarray(0, 20), { final: false }));
        parser.push(rawFrame(Buffer.from("ping"), { opcode: 0x9 }));
        parser.push(rawFrame(payload.subarray(20), { opcode: 0x0 }));

        expect(statuses).to.deep.equal([{ agentId: "agent-1", running: true }]);
    });

    it("observes masked and byte-at-a-time status frames", () => {
        const statuses: unknown[] = [];
        const parser = new DshSessionStatusFrameParser((status) =>
            statuses.push(status)
        );

        pushInChunks(
            parser,
            rawFrame(statusPayload("agent-1", true), {
                mask: Buffer.from([1, 2, 3, 4])
            }),
            1
        );
        pushInChunks(parser, rawFrame(statusPayload("agent-1", false)), 1);

        expect(statuses).to.deep.equal([
            { agentId: "agent-1", running: true },
            { agentId: "agent-1", running: false }
        ]);
    });

    it("ignores compressed and binary messages but keeps observing", () => {
        const statuses: unknown[] = [];
        const parser = new DshSessionStatusFrameParser((status) =>
            statuses.push(status)
        );

        parser.push(rawFrame(statusPayload("agent-1", true), { rsv1: true }));
        parser.push(rawFrame(statusPayload("agent-1", true), { opcode: 0x2 }));
        parser.push(rawFrame(statusPayload("agent-2", true)));

        expect(statuses).to.deep.equal([{ agentId: "agent-2", running: true }]);
    });

    it("reports why it stops observing a frame length it cannot represent", () => {
        const statuses: unknown[] = [];
        const stops: string[] = [];
        const parser = new DshSessionStatusFrameParser(
            (status) => statuses.push(status),
            (reason) => stops.push(reason)
        );
        const header = Buffer.alloc(10);
        header[0] = 0x81;
        header[1] = 127;
        header.writeBigUInt64BE(BigInt(Number.MAX_SAFE_INTEGER) + 1n, 2);

        parser.push(header);
        parser.push(rawFrame(statusPayload("agent-1", true)));

        expect(statuses).to.deep.equal([]);
        expect(stops).to.have.length(1);
    });

    it("extracts an authoritative running baseline from session/list", () => {
        expect(
            runningSessionIds({
                kind: "value",
                value: [
                    { sessionId: "idle", running: false },
                    { sessionId: "active", running: true }
                ]
            })
        ).to.deep.equal(["active"]);
    });

    it("ignores a running snapshot when no browser socket is active", async () => {
        const renewals: Date[] = [];
        const tracker = new ForegroundActivityTracker(async (_userId, at) => {
            renewals.push(at);
        }, 60 * 60 * 1000);

        tracker.replaceSnapshot(
            "user-1",
            ["agent-1"],
            tracker.beginSnapshot("user-1")
        );
        tracker.renewActive("user-1");
        await Promise.resolve();

        expect(renewals).to.deep.equal([]);
        tracker.close();
    });

    it("does not resurrect activity from a response arriving after disconnect", async () => {
        const renewals: Date[] = [];
        const socket = Symbol("socket");
        const tracker = new ForegroundActivityTracker(
            async (_userId, at) => {
                renewals.push(at);
            },
            60 * 60 * 1000,
            () => new Date("2026-10-10T12:00:00.000Z"),
            100
        );

        tracker.connect("user-1", socket);
        const token = tracker.beginSnapshot("user-1");
        tracker.disconnect("user-1", socket);
        tracker.replaceSnapshot("user-1", ["agent-1"], token);
        tracker.renewActive("user-1");
        await Promise.resolve();

        expect(renewals).to.deep.equal([]);
        tracker.close();
    });

    it("defers an older response while a newer successful request is pending", async () => {
        const renewals: Date[] = [];
        const tracker = new ForegroundActivityTracker(async (_userId, at) => {
            renewals.push(at);
        }, 60 * 60 * 1000);
        tracker.connect("user-1", Symbol("socket"));
        const older = tracker.beginSnapshot("user-1");
        const newer = tracker.beginSnapshot("user-1");

        tracker.replaceSnapshot("user-1", ["agent-1"], older);
        tracker.renewActive("user-1");
        await Promise.resolve();
        expect(renewals).to.deep.equal([]);

        tracker.replaceSnapshot("user-1", [], newer);
        tracker.renewActive("user-1");
        await Promise.resolve();
        expect(renewals).to.deep.equal([]);
        tracker.close();
    });

    it("accepts an older valid response when a newer request fails", async () => {
        const renewals: Date[] = [];
        const tracker = new ForegroundActivityTracker(async (_userId, at) => {
            renewals.push(at);
        }, 60 * 60 * 1000);
        tracker.connect("user-1", Symbol("socket"));
        const older = tracker.beginSnapshot("user-1");
        const failedNewer = tracker.beginSnapshot("user-1");

        tracker.replaceSnapshot("user-1", ["agent-1"], older);
        await Promise.resolve();
        expect(renewals).to.deep.equal([]);

        tracker.cancelSnapshot("user-1", failedNewer);
        await Promise.resolve();
        expect(renewals).to.have.length(1);
        tracker.close();
    });

    it("rejects a pre-disconnect snapshot after reconnect", async () => {
        const renewals: Date[] = [];
        const tracker = new ForegroundActivityTracker(async (_userId, at) => {
            renewals.push(at);
        }, 60 * 60 * 1000);
        const firstSocket = Symbol("first");
        tracker.connect("user-1", firstSocket);
        const stale = tracker.beginSnapshot("user-1");
        tracker.disconnect("user-1", firstSocket);
        tracker.connect("user-1", Symbol("reconnected"));

        tracker.replaceSnapshot("user-1", ["agent-1"], stale);
        tracker.renewActive("user-1");
        await Promise.resolve();

        expect(renewals).to.deep.equal([]);
        tracker.close();
    });

    it("keeps a valid baseline across unrelated socket churn", async () => {
        const renewals: Date[] = [];
        const tracker = new ForegroundActivityTracker(async (_userId, at) => {
            renewals.push(at);
        }, 60 * 60 * 1000);
        const survivingSocket = Symbol("surviving");
        const otherSocket = Symbol("other");
        tracker.connect("user-1", survivingSocket);
        const baseline = tracker.beginSnapshot("user-1");

        tracker.connect("user-1", otherSocket);
        tracker.disconnect("user-1", otherSocket);
        tracker.replaceSnapshot("user-1", ["agent-1"], baseline);
        await Promise.resolve();

        expect(renewals).to.have.length(1);
        tracker.close();
    });

    it("retains activity across duplicate sockets and reconnect baseline", async () => {
        const renewals: Date[] = [];
        const firstSocket = Symbol("first");
        const secondSocket = Symbol("second");
        const tracker = new ForegroundActivityTracker(
            async (_userId, at) => {
                renewals.push(at);
            },
            60 * 60 * 1000,
            () => new Date("2026-10-10T12:00:00.000Z"),
            1
        );

        tracker.connect("user-1", firstSocket);
        tracker.connect("user-1", secondSocket);
        tracker.status("user-1", "agent-1", true, firstSocket);
        tracker.status("user-1", "agent-1", true, secondSocket);
        tracker.disconnect("user-1", firstSocket);
        await new Promise((resolve) => setTimeout(resolve, 5));
        const beforeSecondSocketRenewal = renewals.length;
        tracker.renewActive("user-1");
        await Promise.resolve();
        expect(renewals).to.have.length(beforeSecondSocketRenewal + 1);

        tracker.disconnect("user-1", secondSocket);
        const reconnectedSocket = Symbol("reconnected");
        tracker.connect("user-1", reconnectedSocket);
        tracker.replaceSnapshot(
            "user-1",
            ["agent-1"],
            tracker.beginSnapshot("user-1")
        );
        await new Promise((resolve) => setTimeout(resolve, 5));
        const beforeReconnectRenewal = renewals.length;
        tracker.renewActive("user-1");
        await Promise.resolve();
        expect(renewals).to.have.length(beforeReconnectRenewal + 1);

        tracker.replaceSnapshot("user-1", [], tracker.beginSnapshot("user-1"));
        const afterSettlement = renewals.length;
        tracker.renewActive("user-1");
        await Promise.resolve();
        expect(renewals).to.have.length(afterSettlement);
        tracker.close();
    });

    it("expires a running snapshot after the last socket disconnects", async () => {
        const renewals: Date[] = [];
        const socket = Symbol("socket");
        const tracker = new ForegroundActivityTracker(
            async (_userId, at) => {
                renewals.push(at);
            },
            60 * 60 * 1000,
            () => new Date("2026-10-10T12:00:00.000Z"),
            1
        );
        tracker.connect("user-1", socket);
        tracker.replaceSnapshot(
            "user-1",
            ["agent-1"],
            tracker.beginSnapshot("user-1")
        );
        tracker.disconnect("user-1", socket);
        await new Promise((resolve) => setTimeout(resolve, 5));
        const afterDisconnect = renewals.length;
        tracker.renewActive("user-1");
        await Promise.resolve();
        expect(renewals).to.have.length(afterDisconnect);
        tracker.close();
    });

    it("fires bounded periodic renewal while a turn remains running", async () => {
        let renewals = 0;
        const tracker = new ForegroundActivityTracker(async () => {
            renewals += 1;
        }, 10);
        tracker.status("user-1", "agent-1", true);
        await new Promise((resolve) => setTimeout(resolve, 35));
        tracker.status("user-1", "agent-1", false);
        tracker.close();
        expect(renewals).to.be.greaterThan(1);
    });

    it("renews a foreground turn across the suspension threshold", async () => {
        let now = new Date("2026-10-10T12:00:00.000Z");
        const renewals: Date[] = [];
        const tracker = new ForegroundActivityTracker(
            async (_userId, at) => {
                renewals.push(at);
            },
            60 * 60 * 1000,
            () => now
        );

        tracker.status("user-1", "agent-1", true);
        await Promise.resolve();
        now = new Date("2026-10-10T12:31:00.000Z");
        tracker.renewActive("user-1");
        await Promise.resolve();
        tracker.status("user-1", "agent-1", false);
        await Promise.resolve();
        tracker.close();

        expect(renewals.map((at) => at.toISOString())).to.deep.equal([
            "2026-10-10T12:00:00.000Z",
            "2026-10-10T12:31:00.000Z",
            "2026-10-10T12:31:00.000Z"
        ]);
    });
    it("renews a turn started on a browser that replaced another within the grace period", async () => {
        const renewals: Date[] = [];
        const tracker = new ForegroundActivityTracker(
            async (_userId, at) => {
                renewals.push(at);
            },
            60 * 60 * 1000,
            () => new Date("2026-10-10T12:00:00.000Z"),
            1
        );
        const first = Symbol("first");
        const second = Symbol("second");

        tracker.connect("user-1", first);
        tracker.replaceSnapshot("user-1", [], tracker.beginSnapshot("user-1"));
        tracker.disconnect("user-1", first);
        tracker.connect("user-1", second);
        tracker.replaceSnapshot("user-1", [], tracker.beginSnapshot("user-1"));
        tracker.status("user-1", "agent-1", true, second);
        // Let the first browser's grace period expire.
        await new Promise((resolve) => setTimeout(resolve, 5));
        const beforeRenewal = renewals.length;
        tracker.renewActive("user-1");
        await Promise.resolve();
        tracker.close();

        expect(renewals).to.have.length(beforeRenewal + 1);
    });

    it("logs status transitions, renewals and the end of renewal", async () => {
        const messages: string[] = [];
        const socket = Symbol("socket");
        const tracker = new ForegroundActivityTracker(
            async () => undefined,
            60 * 60 * 1000,
            () => new Date("2026-10-10T12:00:00.000Z"),
            1,
            (message) => messages.push(message)
        );

        tracker.connect("user-1", socket);
        tracker.status("user-1", "agent-1", true, socket);
        tracker.status("user-1", "agent-1", true, socket);
        tracker.renewActive("user-1");
        tracker.status("user-1", "agent-1", false, socket);
        tracker.replaceSnapshot(
            "user-1",
            ["agent-2"],
            tracker.beginSnapshot("user-1")
        );
        tracker.disconnect("user-1", socket);
        tracker.replaceSnapshot("user-1", ["agent-3"], undefined);
        await new Promise((resolve) => setTimeout(resolve, 5));
        tracker.close();

        expect(messages).to.deep.equal([
            "Foreground activity: session agent-1 of user user-1 is running",
            "Foreground activity: renewing user user-1 for running sessions agent-1",
            "Foreground activity: session agent-1 of user user-1 settled",
            "Foreground activity: session list for user user-1 replaced running sessions [] with [agent-2]",
            "Foreground activity: ignored a session list for user user-1 (running: agent-3): no browser was connected when it was requested",
            "Foreground activity: stopped renewing sessions agent-2 of user user-1: no browser connection remains; no tracked running sessions remain"
        ]);
    });

    it("logs which sessions stop renewing when another browser stays connected", async () => {
        const messages: string[] = [];
        const first = Symbol("first");
        const second = Symbol("second");
        const tracker = new ForegroundActivityTracker(
            async () => undefined,
            60 * 60 * 1000,
            () => new Date("2026-10-10T12:00:00.000Z"),
            1,
            (message) => messages.push(message)
        );

        tracker.connect("user-1", first);
        tracker.connect("user-1", second);
        tracker.status("user-1", "agent-1", true, first);
        tracker.status("user-1", "agent-2", true, first);
        tracker.status("user-1", "agent-2", true, second);
        tracker.disconnect("user-1", first);
        await new Promise((resolve) => setTimeout(resolve, 5));
        tracker.disconnect("user-1", second);
        await new Promise((resolve) => setTimeout(resolve, 5));
        tracker.close();

        expect(messages.slice(2)).to.deep.equal([
            "Foreground activity: stopped renewing sessions agent-1 of user user-1: the browser connection that reported them closed, and no connected browser has reported them running",
            "Foreground activity: stopped renewing sessions agent-2 of user user-1: no browser connection remains; no tracked running sessions remain"
        ]);
    });
});
