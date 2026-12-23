import React from "react";
import { createRoot, Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { MemoryRouter } from "react-router-dom";

jest.mock("react", () =>
    jest.requireActual(
        require.resolve("react", {
            paths: [require.resolve("react-dom")]
        })
    )
);

const ADMIN_ROLE = "00000000-0000-0003-0000-000000000000";
let mockUserState: any;
const mockFetchRecords = jest.fn();

jest.mock("react-redux", () => ({
    useSelector: (selector: any) => selector(mockUserState)
}));
jest.mock("api-clients/RegistryApis", () => ({
    ...jest.requireActual("./testAspectQuery"),
    fetchRecords: (...args: any[]) => mockFetchRecords(...args)
}));
jest.mock("rsuite", () => {
    const Input = ({ value, onChange, onKeyDown, placeholder }: any) => (
        <input
            placeholder={placeholder}
            value={value}
            onChange={(e) => onChange?.(e.target.value)}
            onKeyDown={onKeyDown}
        />
    );
    const InputGroup = ({ children }: any) => <div>{children}</div>;
    InputGroup.Button = ({ children, onClick }: any) => (
        <button onClick={onClick}>{children}</button>
    );
    const IconButton = ({ title, onClick }: any) => (
        <button title={title} onClick={onClick} />
    );
    return { Input, InputGroup, IconButton };
});
jest.mock("rsuite/Button", () => ({ children, onClick, disabled }: any) => (
    <button onClick={onClick} disabled={disabled}>
        {children}
    </button>
));
jest.mock("rsuite/ButtonGroup", () => ({ children }: any) => (
    <div>{children}</div>
));
jest.mock("rsuite/Whisper", () => ({ children }: any) => <>{children}</>);
jest.mock("rsuite/Popover", () => ({ children }: any) => (
    <span>{children}</span>
));
jest.mock("rsuite/List", () => {
    const List = ({ children }: any) => <ul>{children}</ul>;
    List.Item = ({ children }: any) => <li>{children}</li>;
    return List;
});
jest.mock("api-clients/AuthApis", () => ({
    deleteAccessGroup: jest.fn()
}));
jest.mock("../../helpers/reportError", () => jest.fn());
jest.mock("../UserNameLabel", () => () => null);
jest.mock("Components/DateDisplayWithTooltip", () => () => null);
jest.mock("./AccessGroupFormPopUp", () => {
    const ReactActual = jest.requireActual("react");
    return ReactActual.forwardRef(() => null);
});
jest.mock("./ConfirmDialog", () => ({ open: jest.fn() }));
jest.mock("../VisibleForUser", () => ({ children }: any) => <>{children}</>);
jest.mock("rsuite/Table", () => {
    // the same React as react-dom (see the "react" mock above)
    const ReactActual = require("react");
    const RowsContext = ReactActual.createContext([]);
    const Table = ({ children, data }: any) => (
        <RowsContext.Provider value={data || []}>
            <div>{children}</div>
        </RowsContext.Provider>
    );
    Table.Column = ({ children, resizable, fixed }: any) => (
        <div
            data-column="true"
            data-resizable={resizable ? "true" : "false"}
            data-fixed={fixed || ""}
        >
            {children}
        </div>
    );
    Table.HeaderCell = ({ children }: any) => (
        <span data-header="true">{children}</span>
    );
    Table.Cell = ({ children, dataKey }: any) => {
        const rows = ReactActual.useContext(RowsContext);
        return (
            <>
                {rows.map((row: any) => (
                    <div key={row.id} data-row={row.id}>
                        {typeof children === "function"
                            ? children(row)
                            : row[dataKey]}
                    </div>
                ))}
            </>
        );
    };
    return Table;
});
jest.mock("rsuite/Checkbox", () => ({ children, checked, onChange }: any) => (
    <label>
        <input
            type="checkbox"
            checked={!!checked}
            onChange={(e) => onChange?.(undefined, e.target.checked, e)}
        />
        {children}
    </label>
));

// eslint-disable-next-line import/first
import AccessGroupDataGrid from "./AccessGroupDataGrid";

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
    (global as any).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
    mockFetchRecords.mockReset();
    mockFetchRecords.mockResolvedValue({ records: [], hasMore: false });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

function setUser(roleIds: string[]) {
    mockUserState = {
        userManagement: {
            user: {
                id: "00000000-0000-4000-8000-000000000001",
                roles: roleIds.map((id) => ({ id })),
                permissions: []
            }
        }
    };
}

async function flush() {
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
}

async function render() {
    act(() =>
        root.render(
            <MemoryRouter>
                <AccessGroupDataGrid />
            </MemoryRouter>
        )
    );
    await flush();
}

function lastQueries(): string[] {
    const calls = mockFetchRecords.mock.calls;
    const query = calls[calls.length - 1][0];
    return (query.aspectQueries || []).map(
        (q: any) => `${q.path}${q.operator}${q.value}|${q.isAndQuery}`
    );
}

const EXCLUDE_SHARE_GROUPS = [
    "access-group-details.resourceUri:!object/agentSkill/user|true",
    "access-group-details.resourceUri:!object/agentSkill/system|true"
];

function showShareGroupsBox(): HTMLInputElement | null {
    const label = Array.from(container.querySelectorAll("label")).find((l) =>
        l.textContent?.includes("Show Agent Skill share groups")
    );
    return label ? label.querySelector("input") : null;
}

function columns() {
    return Array.from(
        container.querySelectorAll<HTMLElement>("[data-column]")
    ).map((col) => ({
        header: col.querySelector("[data-header]")?.textContent?.trim(),
        resizable: col.dataset.resizable === "true",
        fixed: col.dataset.fixed
    }));
}

describe("AccessGroupDataGrid", () => {
    it("leaves out Agent Skill share groups for a user without the admin role, with no option to show them", async () => {
        setUser([]);
        await render();
        expect(lastQueries()).toEqual(EXCLUDE_SHARE_GROUPS);
        expect(showShareGroupsBox()).toBeNull();
    });

    it("lets an admin show Agent Skill share groups, hidden by default", async () => {
        setUser([ADMIN_ROLE]);
        await render();
        expect(lastQueries()).toEqual(EXCLUDE_SHARE_GROUPS);

        const box = showShareGroupsBox();
        expect(box).not.toBeNull();
        expect(box!.checked).toBe(false);

        act(() => box!.click());
        await flush();
        expect(lastQueries()).toEqual([]);

        act(() => showShareGroupsBox()!.click());
        await flush();
        expect(lastQueries()).toEqual(EXCLUDE_SHARE_GROUPS);
    });

    it("has no Description column, and every column but Action can be resized", async () => {
        setUser([]);
        await render();
        expect(columns()).toEqual([
            { header: "Name", resizable: true, fixed: "" },
            { header: "Allowed Operations", resizable: true, fixed: "" },
            { header: "Create By", resizable: true, fixed: "" },
            { header: "Create Time", resizable: true, fixed: "" },
            { header: "Action", resizable: false, fixed: "right" }
        ]);
    });

    it("offers no Edit button on an Agent Skill share group, but keeps View and Delete", async () => {
        setUser([ADMIN_ROLE]);
        mockFetchRecords.mockResolvedValue({
            hasMore: false,
            records: [
                {
                    id: "record-group",
                    aspects: {
                        "access-group-details": {
                            name: "Records",
                            resourceUri: "object/record",
                            operationUris: ["object/record/read"]
                        }
                    }
                },
                {
                    id: "share-group",
                    aspects: {
                        "access-group-details": {
                            name: "Agent Skill share",
                            resourceUri: "object/agentSkill/user",
                            operationUris: ["object/agentSkill/user/read"]
                        }
                    }
                }
            ]
        });
        await render();
        const titles = (rowId: string) =>
            Array.from(
                container.querySelectorAll(`[data-row="${rowId}"] button`)
            ).map((b) => b.getAttribute("title"));
        expect(titles("record-group")).toEqual([
            "Open the access group details",
            "Edit the access group",
            "Delete the access group"
        ]);
        expect(titles("share-group")).toEqual([
            "Open the access group details",
            "Delete the access group"
        ]);
    });
});
