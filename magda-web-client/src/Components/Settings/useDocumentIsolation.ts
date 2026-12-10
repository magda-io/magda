import { RefObject, useLayoutEffect } from "react";

export const SCROLL_LOCKED_CLASS = "agent-workspace-scroll-locked";

type SavedState = {
    element: Element;
    inert: boolean;
    ariaHidden: string | null;
};

function restoreAttribute(
    element: Element,
    name: string,
    value: string | null
) {
    if (value === null) {
        element.removeAttribute(name);
    } else {
        element.setAttribute(name, value);
    }
}

/**
 * While `active`, make everything outside `keep` unreachable (mouse, keyboard
 * and assistive technology) and stop the page behind it from scrolling.
 * Only elements present when it becomes active are changed, so dialogs that
 * open later (portals added to `<body>`) stay usable. Everything is restored
 * when it becomes inactive or the component unmounts, and focus then moves to
 * `restoreFocus` when that's still on the page.
 */
export default function useDocumentIsolation(
    active: boolean,
    keep: RefObject<HTMLElement>,
    restoreFocus?: RefObject<HTMLElement>
): void {
    useLayoutEffect(() => {
        const kept = keep.current;
        if (!active || !kept) return;

        const saved: SavedState[] = [];
        for (
            let node: Element = kept;
            node.parentElement && node !== document.body;
            node = node.parentElement
        ) {
            Array.from(node.parentElement.children).forEach((sibling) => {
                if (sibling === node) return;
                saved.push({
                    element: sibling,
                    inert: sibling.hasAttribute("inert"),
                    ariaHidden: sibling.getAttribute("aria-hidden")
                });
                sibling.setAttribute("inert", "");
                sibling.setAttribute("aria-hidden", "true");
            });
        }
        const root = document.documentElement;
        root.classList.add(SCROLL_LOCKED_CLASS);

        const focusTarget = restoreFocus?.current;
        return () => {
            saved.forEach(({ element, inert, ariaHidden }) => {
                restoreAttribute(element, "inert", inert ? "" : null);
                restoreAttribute(element, "aria-hidden", ariaHidden);
            });
            root.classList.remove(SCROLL_LOCKED_CLASS);
            if (focusTarget?.isConnected) focusTarget.focus();
        };
    }, [active, keep, restoreFocus]);
}
