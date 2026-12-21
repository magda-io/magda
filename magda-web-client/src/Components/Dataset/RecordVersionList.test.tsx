import React from "react";
import { createRoot, Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import RecordVersionList from "./RecordVersionList";

// Ensure the component and `react-dom` share one React instance (hooks need
// it) whichever node_modules layout the workspace install produced.
jest.mock("react", () =>
    jest.requireActual(
        require.resolve("react", {
            paths: [require.resolve("react-dom")]
        })
    )
);

// The user name label fetches from the auth API, and the link needs a router.
// Neither matters to the version heading's date.
jest.mock("Components/UserNameLabel", () => ({
    __esModule: true,
    default: ({ userId }: { userId?: string }) => <span>{userId}</span>
}));
jest.mock("Components/Common/CommonLink", () => ({
    __esModule: true,
    default: ({ href, children }: { href?: string; children?: any }) => (
        <a href={href}>{children}</a>
    )
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

it("shows the day of the month in a version's created date", () => {
    act(() => {
        root.render(
            <RecordVersionList
                recordPageBaseUrl="/dataset/ds-1/details"
                versionData={{
                    currentVersionNumber: 0,
                    versions: [
                        {
                            versionNumber: 0,
                            // No offset, so it is read as local time and the
                            // expected text holds in every time zone.
                            createTime: "2026-12-21T13:03:00",
                            creatorId: "user-1",
                            description: "initial version",
                            title: "test.csv"
                        }
                    ]
                }}
            />
        );
    });

    const heading = container.querySelector(".create-time-and-author-section")!;
    expect(heading.textContent).toContain(
        "(Created on 21st Dec 2026 01:03 pm by user-1)"
    );
});
