import React from "react";
import { createRoot, Root } from "react-dom/client";
import { act } from "react-dom/test-utils";

jest.mock("react", () =>
    jest.requireActual(
        require.resolve("react", {
            paths: [require.resolve("react-dom")]
        })
    )
);

const mockFetchRecords = jest.fn();

jest.mock("api-clients/RegistryApis", () => ({
    ...jest.requireActual("./testAspectQuery"),
    fetchRecords: (...args: any[]) => mockFetchRecords(...args)
}));
jest.mock("../../helpers/reportError", () => jest.fn());
jest.mock("../UserNameLabel", () => () => null);
jest.mock("Components/DateDisplayWithTooltip", () => () => null);
jest.mock("rsuite", () => {
    const InputGroup = ({ children }: any) => <div>{children}</div>;
    InputGroup.Button = ({ children }: any) => <button>{children}</button>;
    return { Input: () => <input />, InputGroup, IconButton: () => null };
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
jest.mock("rsuite/Table", () => {
    const Table = ({ children }: any) => <div>{children}</div>;
    Table.Column = ({ children }: any) => <div>{children}</div>;
    Table.HeaderCell = ({ children }: any) => <span>{children}</span>;
    Table.Cell = () => null;
    return Table;
});

// eslint-disable-next-line import/first
import AccessGroupSelectionDataGrid from "./AccessGroupSelectionDataGrid";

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

async function flush() {
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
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

describe("AccessGroupSelectionDataGrid", () => {
    it("never offers Agent Skill share groups", async () => {
        act(() =>
            root.render(
                <AccessGroupSelectionDataGrid onGroupSeleted={jest.fn()} />
            )
        );
        await flush();
        expect(lastQueries()).toEqual(EXCLUDE_SHARE_GROUPS);
    });
});
