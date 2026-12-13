/**
 * Search text the user entered in Magda's own search box in this tab (typed,
 * or chosen from their search history). Chat to Magda uses it to tell the
 * agent whether the current search came from the user or from a link, which
 * anyone can write. Kept in memory only: after a reload every search counts as
 * coming from a link, which is the cautious answer.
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
