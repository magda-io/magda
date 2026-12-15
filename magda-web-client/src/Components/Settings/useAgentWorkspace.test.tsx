import React, { StrictMode } from "react";
import { createRoot, Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import useAgentWorkspace from "./useAgentWorkspace";
import {
    createWorkspaceOpeningPreparation,
    WorkspaceOpeningPreparation
} from "./agentWorkspaceOpeningPreparation";
import * as apis from "../../api-clients/AgentWorkspaceApis";

jest.mock("react", () =>
    jest.requireActual(
        require.resolve("react", { paths: [require.resolve("react-dom")] })
    )
);
jest.mock("../../config", () => ({ config: { baseUrl: "/" } }));
jest.mock("../../api-clients/AgentWorkspaceApis", () => ({
    getAgentWorkspaceStatus: jest.fn(),
    startAgentWorkspace: jest.fn(),
    resumeAgentWorkspace: jest.fn(),
    deleteAgentWorkspace: jest.fn(),
    resetAgentWorkspace: jest.fn(),
    isAgentWorkspacePollingState: jest.fn(),
    startAgentWorkspaceStatusPolling: jest.fn()
}));

const mocked = apis as jest.Mocked<typeof apis>;
const state = (value: apis.AgentWorkspaceState): apis.AgentWorkspaceStatus => ({
    state: value
});
function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((yes, no) => {
        resolve = yes;
        reject = no;
    });
    return { promise, resolve, reject };
}

describe("useAgentWorkspace opening preparation and lifecycle races", () => {
    let container: HTMLDivElement;
    let root: Root;
    let rootMounted: boolean;
    let current: ReturnType<typeof useAgentWorkspace>;
    let visibility: DocumentVisibilityState;
    let opening: WorkspaceOpeningPreparation;
    let renders: Array<{ state?: apis.AgentWorkspaceState; action?: string }>;
    let polls: Array<{
        callback: () => Promise<void>;
        interval: number;
        active: boolean;
        cancel: jest.Mock;
    }>;

    function Probe({
        preparation
    }: {
        preparation?: WorkspaceOpeningPreparation;
    }) {
        current = useAgentWorkspace(preparation);
        renders.push({ state: current.status?.state, action: current.action });
        return (
            <div>
                <output data-testid="state">
                    {current.status?.state || "unknown"}
                </output>
                <output data-testid="action">{current.action || "idle"}</output>
                <output data-testid="loading">{String(current.loading)}</output>
                <output data-testid="error">
                    {current.requestError || ""}
                </output>
                {current.status?.state === "READY" ? (
                    <iframe title="Ready runtime" />
                ) : null}
            </div>
        );
    }
    const flush = () =>
        act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
    const mount = async (
        preparation: WorkspaceOpeningPreparation | undefined = opening,
        strict = false
    ) => {
        act(() => {
            root.render(
                strict ? (
                    <StrictMode>
                        <Probe preparation={preparation} />
                    </StrictMode>
                ) : (
                    <Probe preparation={preparation} />
                )
            );
        });
        await flush();
    };
    const unmount = async () => {
        act(() => root.unmount());
        rootMounted = false;
        await flush();
    };
    const activePolls = () => polls.filter((poll) => poll.active);
    const pollTo = async (next: apis.AgentWorkspaceState) => {
        const active = activePolls();
        expect(active).toHaveLength(1);
        mocked.getAgentWorkspaceStatus.mockResolvedValueOnce(state(next));
        await act(async () => {
            await active[0].callback();
        });
        await flush();
    };
    const refreshTo = async (next: apis.AgentWorkspaceState) => {
        mocked.getAgentWorkspaceStatus.mockResolvedValueOnce(state(next));
        await act(async () => {
            await current.refresh();
        });
        await flush();
    };
    const visible = async () => {
        act(() => {
            visibility = "visible";
            document.dispatchEvent(new Event("visibilitychange"));
        });
        await flush();
    };
    const writes = () =>
        mocked.startAgentWorkspace.mock.calls.length +
        mocked.resumeAgentWorkspace.mock.calls.length;

    beforeAll(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    });
    beforeEach(() => {
        jest.resetAllMocks();
        opening = createWorkspaceOpeningPreparation();
        renders = [];
        polls = [];
        visibility = "visible";
        Object.defineProperty(document, "visibilityState", {
            configurable: true,
            get: () => visibility
        });
        mocked.getAgentWorkspaceStatus.mockResolvedValue(state("READY"));
        mocked.startAgentWorkspace.mockResolvedValue(state("ALLOCATING"));
        mocked.resumeAgentWorkspace.mockResolvedValue(state("RESUMING"));
        mocked.isAgentWorkspacePollingState.mockImplementation((value) =>
            [
                "ALLOCATING",
                "BOOTSTRAPPING",
                "READY",
                "SUSPENDING",
                "RESUMING",
                "DELETING"
            ].includes(value || "")
        );
        mocked.startAgentWorkspaceStatusPolling.mockImplementation(
            (callback, interval) => {
                const poll = {
                    callback,
                    interval,
                    active: true,
                    cancel: jest.fn()
                };
                poll.cancel.mockImplementation(() => {
                    poll.active = false;
                });
                polls.push(poll);
                return poll.cancel;
            }
        );
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        rootMounted = true;
    });
    afterEach(async () => {
        if (rootMounted) await unmount();
        container.remove();
        jest.restoreAllMocks();
    });

    const initialStates: Array<[
        apis.AgentWorkspaceState,
        "start" | "resume" | undefined
    ]> = [
        ["ABSENT", "start"],
        ["SUSPENDED", "resume"],
        ["READY", undefined],
        ["ALLOCATING", undefined],
        ["BOOTSTRAPPING", undefined],
        ["RESUMING", undefined],
        ["SUSPENDING", undefined],
        ["DELETING", undefined],
        ["FAILED", undefined],
        ["DEGRADED", undefined]
    ];
    it.each(initialStates)(
        "initial %s permits only opening action %s",
        async (initial, expected) => {
            mocked.getAgentWorkspaceStatus.mockResolvedValue(state(initial));
            const accept = jest.spyOn(opening, "acceptStatus");
            mocked.startAgentWorkspace.mockImplementation(async () => {
                expect(opening.pending).toBe(false);
                expect(accept).toHaveReturnedWith("start");
                return state("ALLOCATING");
            });
            mocked.resumeAgentWorkspace.mockImplementation(async () => {
                expect(opening.pending).toBe(false);
                expect(accept).toHaveReturnedWith("resume");
                return state("RESUMING");
            });
            await mount();
            expect(mocked.getAgentWorkspaceStatus).toHaveBeenCalledTimes(1);
            expect(mocked.startAgentWorkspace).toHaveBeenCalledTimes(
                expected === "start" ? 1 : 0
            );
            expect(mocked.resumeAgentWorkspace).toHaveBeenCalledTimes(
                expected === "resume" ? 1 : 0
            );
            expect(opening.pending).toBe(initial === "SUSPENDING");
            expect(current.loading).toBe(false);
            // A mutation result is observation only; it must not be fed into the capability.
            expect(accept.mock.calls).toEqual([[initial]]);
        }
    );

    it("waits through the initial SUSPENDING transition and resumes once, consuming before POST", async () => {
        mocked.getAgentWorkspaceStatus.mockResolvedValue(state("SUSPENDING"));
        const post = deferred<apis.AgentWorkspaceStatus>();
        mocked.resumeAgentWorkspace.mockImplementation(() => {
            expect(opening.pending).toBe(false);
            return post.promise;
        });
        await mount();
        expect(opening.pending).toBe(true);
        expect(writes()).toBe(0);
        await pollTo("SUSPENDING");
        expect(opening.pending).toBe(true);
        await pollTo("SUSPENDED");
        expect(mocked.resumeAgentWorkspace).toHaveBeenCalledTimes(1);
        expect(current.action).toBe("resume");
        expect(activePolls()).toHaveLength(0);
        await visible();
        expect(mocked.getAgentWorkspaceStatus).toHaveBeenCalledTimes(3);
        await act(async () => {
            post.resolve(state("RESUMING"));
        });
        await pollTo("READY");
        await pollTo("SUSPENDED");
        await visible();
        expect(mocked.resumeAgentWorkspace).toHaveBeenCalledTimes(1);
    });

    it("invalidates initial SUSPENDING when deletion intervenes and never recreates after ABSENT", async () => {
        mocked.getAgentWorkspaceStatus.mockResolvedValue(state("SUSPENDING"));
        await mount();
        await pollTo("DELETING");
        expect(opening.pending).toBe(false);
        await pollTo("ABSENT");
        mocked.getAgentWorkspaceStatus.mockResolvedValue(state("ABSENT"));
        await visible();
        expect(writes()).toBe(0);
        expect(current.status?.state).toBe("ABSENT");
        // Even returning to the exception state cannot re-arm an intent that
        // was already consumed by deletion.
        await refreshTo("SUSPENDING");
        await pollTo("SUSPENDED");
        expect(writes()).toBe(0);
    });

    it.each([
        "ALLOCATING",
        "BOOTSTRAPPING",
        "RESUMING",
        "DELETING",
        "FAILED",
        "DEGRADED"
    ] as const)(
        "observes initial %s without manufacturing later start/resume intent",
        async (initial) => {
            mocked.getAgentWorkspaceStatus.mockResolvedValue(state(initial));
            await mount();
            expect(opening.pending).toBe(false);
            await refreshTo("ABSENT");
            await refreshTo("SUSPENDED");
            await refreshTo("READY");
            expect(writes()).toBe(0);
        }
    );

    it.each(["ABSENT", "SUSPENDED"] as const)(
        "READY followed later by %s is manual-only, including polling, visibility and rerenders",
        async (later) => {
            await mount();
            await pollTo(later);
            mocked.getAgentWorkspaceStatus.mockResolvedValue(state(later));
            await visible();
            await mount();
            expect(writes()).toBe(0);
            expect(current.status?.state).toBe(later);
            expect(opening.pending).toBe(false);
            const operation =
                later === "ABSENT"
                    ? mocked.startAgentWorkspace
                    : mocked.resumeAgentWorkspace;
            await act(async () => {
                await current.runAction(
                    later === "ABSENT" ? "start" : "resume",
                    operation
                );
            });
            expect(writes()).toBe(1);
        }
    );

    it.each(["ABSENT", "SUSPENDED"] as const)(
        "does not recurse when the opening POST itself returns %s",
        async (returned) => {
            mocked.getAgentWorkspaceStatus.mockResolvedValue(state("ABSENT"));
            mocked.startAgentWorkspace.mockResolvedValue(state(returned));
            await mount();
            expect(current.status?.state).toBe(returned);
            expect(mocked.startAgentWorkspace).toHaveBeenCalledTimes(1);
            mocked.getAgentWorkspaceStatus.mockResolvedValue(state(returned));
            await visible();
            await mount();
            expect(writes()).toBe(1);
        }
    );

    it.each([undefined, 401, 403] as const)(
        "a status GET error (%s) consumes opening intent; later visible success cannot auto-prepare",
        async (code) => {
            const error = Object.assign(new Error("Cannot check workspace"), {
                status: code
            });
            mocked.getAgentWorkspaceStatus.mockRejectedValueOnce(error);
            await mount();
            expect(opening.pending).toBe(false);
            expect(current.status).toBeUndefined();
            expect(current.requestError).toBe("Cannot check workspace");
            mocked.getAgentWorkspaceStatus.mockResolvedValue(state("ABSENT"));
            await visible();
            expect(current.status?.state).toBe("ABSENT");
            expect(current.requestError).toBeUndefined();
            await refreshTo("SUSPENDED");
            expect(writes()).toBe(0);
        }
    );

    it.each(["ABSENT", "SUSPENDED"] as const)(
        "unknown-outcome initial %s POST clears chat status and recovery GET precedes any explicit retry",
        async (initial) => {
            const order: string[] = [];
            mocked.getAgentWorkspaceStatus.mockImplementation(async () => {
                order.push("GET");
                return state(initial);
            });
            const operation =
                initial === "ABSENT"
                    ? mocked.startAgentWorkspace
                    : mocked.resumeAgentWorkspace;
            operation.mockImplementationOnce(async () => {
                order.push("POST failed");
                throw new Error("Response lost after dispatch");
            });
            await mount();
            expect(order).toEqual(["GET", "POST failed"]);
            expect(current.status).toBeUndefined();
            expect(current.requestError).toBe("Response lost after dispatch");
            expect(current.action).toBeUndefined();
            expect(opening.pending).toBe(false);
            expect(container.querySelector("iframe")).toBeNull();
            await act(async () => {
                await current.refresh(true);
            });
            expect(order).toEqual(["GET", "POST failed", "GET"]);
            expect(writes()).toBe(1);
            expect(current.status?.state).toBe(initial);
            operation.mockImplementationOnce(async () => {
                order.push("POST explicit");
                return state("READY");
            });
            await act(async () => {
                await current.runAction(
                    initial === "ABSENT" ? "start" : "resume",
                    operation
                );
            });
            expect(order).toEqual([
                "GET",
                "POST failed",
                "GET",
                "POST explicit"
            ]);
            expect(current.status?.state).toBe("READY");
        }
    );

    it("refreshes a possibly successful failed POST to READY without another write", async () => {
        mocked.getAgentWorkspaceStatus.mockResolvedValueOnce(state("ABSENT"));
        mocked.startAgentWorkspace.mockRejectedValueOnce(
            new Error("Unknown POST outcome")
        );
        await mount();
        expect(current.status).toBeUndefined();
        await refreshTo("READY");
        await pollTo("SUSPENDED");
        expect(writes()).toBe(1);
        expect(mocked.resumeAgentWorkspace).not.toHaveBeenCalled();
    });

    it.each(["hook invalidate", "owner invalidate", "unmount"] as const)(
        "late initial GET after %s cannot dispatch a POST",
        async (cancel) => {
            const get = deferred<apis.AgentWorkspaceStatus>();
            mocked.getAgentWorkspaceStatus.mockReturnValueOnce(get.promise);
            await mount();
            if (cancel === "hook invalidate")
                act(() => {
                    current.invalidate();
                });
            if (cancel === "owner invalidate") opening.invalidate();
            if (cancel === "unmount") await unmount();
            const renderedBefore = renders.length;
            await act(async () => {
                get.resolve(state("ABSENT"));
            });
            expect(writes()).toBe(0);
            expect(opening.pending).toBe(false);
            if (cancel !== "owner invalidate")
                expect(renders).toHaveLength(renderedBefore);
            if (cancel === "unmount") expect(container.innerHTML).toBe("");
        }
    );

    it("ignores a late rejected initial GET after actual disposal without publishing error or writes", async () => {
        const get = deferred<apis.AgentWorkspaceStatus>();
        mocked.getAgentWorkspaceStatus.mockReturnValueOnce(get.promise);
        await mount();
        await unmount();
        const renderedBefore = renders.length;
        await act(async () => {
            get.reject(
                Object.assign(new Error("Late rejected status"), {
                    status: 403
                })
            );
        });
        expect(renders).toHaveLength(renderedBefore);
        expect(container.innerHTML).toBe("");
        expect(opening.pending).toBe(false);
        expect(writes()).toBe(0);
        expect(mocked.getAgentWorkspaceStatus).toHaveBeenCalledTimes(1);
    });

    it.each(["resolve", "reject"] as const)(
        "close during pending preparation POST (%s) cannot render late state, reconnect or compensate",
        async (outcome) => {
            const post = deferred<apis.AgentWorkspaceStatus>();
            mocked.getAgentWorkspaceStatus.mockResolvedValue(state("ABSENT"));
            mocked.startAgentWorkspace.mockReturnValueOnce(post.promise);
            await mount();
            expect(current.action).toBe("start");
            expect(writes()).toBe(1);
            await unmount();
            const renderedBefore = renders.length;
            await act(async () => {
                if (outcome === "resolve") post.resolve(state("READY"));
                else post.reject(new Error("Late POST failure"));
            });
            expect(renders).toHaveLength(renderedBefore);
            expect(container.innerHTML).toBe("");
            expect(mocked.getAgentWorkspaceStatus).toHaveBeenCalledTimes(1);
            expect(mocked.startAgentWorkspace).toHaveBeenCalledTimes(1);
            expect(mocked.resumeAgentWorkspace).not.toHaveBeenCalled();
            expect(mocked.deleteAgentWorkspace).not.toHaveBeenCalled();
            expect(mocked.resetAgentWorkspace).not.toHaveBeenCalled();
        }
    );

    it.each(["READY", "ABSENT", "SUSPENDED"] as const)(
        "only the latest overlapping status GET may consume intent (%s wins)",
        async (winner) => {
            const older = deferred<apis.AgentWorkspaceStatus>();
            const newer = deferred<apis.AgentWorkspaceStatus>();
            mocked.getAgentWorkspaceStatus
                .mockReturnValueOnce(older.promise)
                .mockReturnValueOnce(newer.promise);
            await mount();
            let refresh!: Promise<void>;
            act(() => {
                refresh = current.refresh();
            });
            await act(async () => {
                newer.resolve(state(winner));
                await refresh;
            });
            const acceptedState = current.status?.state;
            const expectedWrites = winner === "READY" ? 0 : 1;
            expect(writes()).toBe(expectedWrites);
            await act(async () => {
                older.resolve(
                    state(winner === "ABSENT" ? "SUSPENDED" : "ABSENT")
                );
            });
            expect(current.status?.state).toBe(acceptedState);
            expect(writes()).toBe(expectedWrites);
            expect(mocked.getAgentWorkspaceStatus).toHaveBeenCalledTimes(2);
        }
    );

    it("a stale rejected GET cannot invalidate a newer initial SUSPENDING capability", async () => {
        const older = deferred<apis.AgentWorkspaceStatus>();
        mocked.getAgentWorkspaceStatus
            .mockReturnValueOnce(older.promise)
            .mockResolvedValueOnce(state("SUSPENDING"));
        await mount();
        await act(async () => {
            await current.refresh();
        });
        expect(opening.pending).toBe(true);
        await act(async () => {
            older.reject(
                Object.assign(new Error("Old denied GET"), { status: 403 })
            );
        });
        expect(opening.pending).toBe(true);
        expect(current.requestError).toBeUndefined();
        await pollTo("SUSPENDED");
        expect(mocked.resumeAgentWorkspace).toHaveBeenCalledTimes(1);
    });

    it("duplicate explicit runAction calls and visibility/poll events cannot overlap a pending POST", async () => {
        await mount();
        const savedPoll = activePolls()[0];
        const post = deferred<apis.AgentWorkspaceStatus>();
        mocked.resumeAgentWorkspace.mockReturnValueOnce(post.promise);
        let first!: Promise<boolean | undefined>;
        let duplicate!: Promise<boolean | undefined>;
        act(() => {
            first = current.runAction("resume", mocked.resumeAgentWorkspace);
            duplicate = current.runAction(
                "resume",
                mocked.resumeAgentWorkspace
            );
            document.dispatchEvent(new Event("visibilitychange"));
        });
        await act(async () => {
            await savedPoll.callback();
        });
        expect(await duplicate).toBe(false);
        expect(mocked.resumeAgentWorkspace).toHaveBeenCalledTimes(1);
        expect(mocked.getAgentWorkspaceStatus).toHaveBeenCalledTimes(1);
        expect(activePolls()).toHaveLength(0);
        await act(async () => {
            post.resolve(state("READY"));
            await first;
        });
        expect(current.action).toBeUndefined();
        expect(activePolls()).toHaveLength(1);
        expect(activePolls()[0]).not.toBe(savedPoll);
        expect(activePolls()[0].interval).toBe(10000);
    });

    it("invalidating an in-flight POST suppresses its late result without leaving action locked", async () => {
        mocked.getAgentWorkspaceStatus.mockResolvedValue(state("ABSENT"));
        const post = deferred<apis.AgentWorkspaceStatus>();
        mocked.startAgentWorkspace.mockReturnValueOnce(post.promise);
        await mount();
        act(() => {
            current.invalidate();
        });
        await act(async () => {
            post.resolve(state("READY"));
        });
        expect(current.status?.state).toBe("ABSENT");
        expect(current.action).toBeUndefined();
        await refreshTo("SUSPENDED");
        expect(writes()).toBe(1);
        expect(mocked.resumeAgentWorkspace).not.toHaveBeenCalled();
    });

    it.each(["ABSENT", "SUSPENDED"] as const)(
        "StrictMode effect replay prepares initial %s once and keeps later recovery manual",
        async (initial) => {
            mocked.getAgentWorkspaceStatus.mockResolvedValue(state(initial));
            await mount(opening, true);
            expect(mocked.getAgentWorkspaceStatus).toHaveBeenCalledTimes(2);
            expect(writes()).toBe(1);
            expect(opening.pending).toBe(false);
            await refreshTo("READY");
            await pollTo("SUSPENDED");
            mocked.getAgentWorkspaceStatus.mockResolvedValue(
                state("SUSPENDED")
            );
            await visible();
            expect(writes()).toBe(1);
            await act(async () => {
                await current.runAction("resume", mocked.resumeAgentWorkspace);
            });
            expect(writes()).toBe(2);
        }
    );

    it("StrictMode ignores a late first setup GET rather than letting it consume the second setup's intent", async () => {
        const first = deferred<apis.AgentWorkspaceStatus>();
        const second = deferred<apis.AgentWorkspaceStatus>();
        mocked.getAgentWorkspaceStatus
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);
        await mount(opening, true);
        await act(async () => {
            first.resolve(state("ABSENT"));
        });
        expect(opening.pending).toBe(true);
        expect(writes()).toBe(0);
        await act(async () => {
            second.resolve(state("SUSPENDED"));
        });
        expect(mocked.startAgentWorkspace).not.toHaveBeenCalled();
        expect(mocked.resumeAgentWorkspace).toHaveBeenCalledTimes(1);
    });

    it.each(["resolve", "reject"] as const)(
        "StrictMode real unmount invalidates after replay microtask and ignores pending GET %s",
        async (outcome) => {
            const replayed = deferred<apis.AgentWorkspaceStatus>();
            const accepted = deferred<apis.AgentWorkspaceStatus>();
            mocked.getAgentWorkspaceStatus
                .mockReturnValueOnce(replayed.promise)
                .mockReturnValueOnce(accepted.promise);
            await mount(opening, true);
            expect(opening.pending).toBe(true);
            act(() => root.unmount());
            rootMounted = false;
            // The replay distinction is intentionally delayed, but the request
            // generation and mounted guard must block writes immediately.
            expect(opening.pending).toBe(true);
            const renderedBefore = renders.length;
            await act(async () => {
                replayed.resolve(state("ABSENT"));
                if (outcome === "resolve") accepted.resolve(state("SUSPENDED"));
                else accepted.reject(new Error("Disposed replay GET failed"));
            });
            expect(opening.pending).toBe(false);
            expect(writes()).toBe(0);
            expect(renders).toHaveLength(renderedBefore);
            expect(container.innerHTML).toBe("");
            expect(activePolls()).toHaveLength(0);
        }
    );

    it.each(["ABSENT", "SUSPENDED"] as const)(
        "Settings with no opening capability keeps initial %s fully manual even under StrictMode",
        async (initial) => {
            mocked.getAgentWorkspaceStatus.mockResolvedValue(state(initial));
            // Explicit undefined requires a direct Probe here because mount defaults
            // to the chatbot opening capability for the other adversarial cases.
            act(() => {
                root.render(
                    <StrictMode>
                        <Probe />
                    </StrictMode>
                );
            });
            await flush();
            expect(writes()).toBe(0);
            await visible();
            await refreshTo(initial === "ABSENT" ? "SUSPENDED" : "ABSENT");
            expect(writes()).toBe(0);
            const operation =
                initial === "ABSENT"
                    ? mocked.startAgentWorkspace
                    : mocked.resumeAgentWorkspace;
            await act(async () => {
                await current.runAction(
                    initial === "ABSENT" ? "start" : "resume",
                    operation
                );
            });
            expect(writes()).toBe(1);
        }
    );

    it("poll subscriptions use current cadence and are disposed on hidden tab and real close", async () => {
        await mount();
        expect(activePolls()[0].interval).toBe(10000);
        await pollTo("SUSPENDING");
        expect(activePolls()[0].interval).toBe(2000);
        act(() => {
            visibility = "hidden";
            document.dispatchEvent(new Event("visibilitychange"));
        });
        expect(activePolls()).toHaveLength(0);
        const getCount = mocked.getAgentWorkspaceStatus.mock.calls.length;
        await unmount();
        await visible();
        expect(mocked.getAgentWorkspaceStatus).toHaveBeenCalledTimes(getCount);
        expect(writes()).toBe(0);
    });
});
