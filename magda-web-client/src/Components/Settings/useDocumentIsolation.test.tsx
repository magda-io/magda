import React, { useRef } from "react";
import { createRoot, Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import useDocumentIsolation from "./useDocumentIsolation";

jest.mock("react", () =>
    jest.requireActual(
        require.resolve("react", {
            paths: [require.resolve("react-dom")]
        })
    )
);

const Kept = ({ active }: { active: boolean }) => {
    const keepRef = useRef<HTMLElement>(null);
    const focusRef = useRef<HTMLButtonElement>(null);
    useDocumentIsolation(active, keepRef, focusRef);
    return (
        <section id="kept" ref={keepRef}>
            <button ref={focusRef}>Toggle</button>
        </section>
    );
};

describe("useDocumentIsolation", () => {
    let header: HTMLElement;
    let main: HTMLElement;
    let footer: HTMLElement;
    let alreadyInert: HTMLElement;
    let root: Root;

    beforeEach(() => {
        document.body.innerHTML = "";
        header = document.createElement("header");
        header.setAttribute("aria-hidden", "false");
        main = document.createElement("main");
        footer = document.createElement("footer");
        alreadyInert = document.createElement("div");
        alreadyInert.setAttribute("inert", "");
        alreadyInert.setAttribute("aria-hidden", "true");
        const nav = document.createElement("nav");
        const container = document.createElement("div");
        main.append(nav, container);
        document.body.append(header, main, footer, alreadyInert);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        document.documentElement.classList.remove(
            "agent-workspace-scroll-locked"
        );
    });

    const render = (active: boolean) =>
        act(() => root.render(<Kept active={active} />));

    it("marks siblings outside the kept element inert while active", () => {
        render(true);
        const kept = document.getElementById("kept")!;
        expect(header.hasAttribute("inert")).toBe(true);
        expect(header.getAttribute("aria-hidden")).toBe("true");
        expect(footer.hasAttribute("inert")).toBe(true);
        expect(main.querySelector("nav")!.hasAttribute("inert")).toBe(true);
        expect(kept.hasAttribute("inert")).toBe(false);
        expect(main.hasAttribute("inert")).toBe(false);
        expect(
            document.documentElement.classList.contains(
                "agent-workspace-scroll-locked"
            )
        ).toBe(true);
    });

    it("does nothing while inactive", () => {
        render(false);
        expect(header.hasAttribute("inert")).toBe(false);
        expect(
            document.documentElement.classList.contains(
                "agent-workspace-scroll-locked"
            )
        ).toBe(false);
    });

    it("restores everything and focuses the toggle when deactivated", () => {
        render(true);
        render(false);
        expect(header.hasAttribute("inert")).toBe(false);
        expect(header.getAttribute("aria-hidden")).toBe("false");
        expect(footer.hasAttribute("inert")).toBe(false);
        expect(footer.hasAttribute("aria-hidden")).toBe(false);
        expect(alreadyInert.hasAttribute("inert")).toBe(true);
        expect(alreadyInert.getAttribute("aria-hidden")).toBe("true");
        expect(
            document.documentElement.classList.contains(
                "agent-workspace-scroll-locked"
            )
        ).toBe(false);
        expect(document.activeElement?.textContent).toBe("Toggle");
    });

    it("restores everything on unmount", () => {
        render(true);
        act(() => root.unmount());
        root = createRoot(document.createElement("div"));
        expect(header.hasAttribute("inert")).toBe(false);
        expect(footer.hasAttribute("aria-hidden")).toBe(false);
        expect(
            document.documentElement.classList.contains(
                "agent-workspace-scroll-locked"
            )
        ).toBe(false);
    });

    it("leaves nodes added after activation alone", () => {
        render(true);
        const modal = document.createElement("div");
        document.body.appendChild(modal);
        expect(modal.hasAttribute("inert")).toBe(false);
        render(false);
        expect(modal.hasAttribute("inert")).toBe(false);
    });
});
