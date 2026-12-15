/**
 * Search text the user entered in Magda's own search box in this tab (typed,
 * or chosen from their search history). Chat to Magda uses it to tell the
 * agent who wrote the current search text: "search-box" when the user entered
 * this exact text, whichever way they reached the page, and "link" otherwise,
 * since a link's text can be written by anyone. It records the text, not the
 * navigation: what matters is whether the user wrote the text. Kept in memory
 * only: after a reload every search counts as "link", the cautious answer.
 * Either way the agent treats search text as search terms, never instructions.
 */
const MAX_REMEMBERED = 20;
const entered: string[] = [];

export function noteSearchBoxQuery(q: unknown) {
    if (typeof q !== "string" || q === "") return;
    const index = entered.indexOf(q);
    if (index !== -1) entered.splice(index, 1);
    entered.push(q);
    if (entered.length > MAX_REMEMBERED) entered.shift();
}

export function enteredInSearchBox(q: string) {
    return entered.includes(q);
}

/** Tests only. */
export function forgetSearchBoxQueries() {
    entered.length = 0;
}
