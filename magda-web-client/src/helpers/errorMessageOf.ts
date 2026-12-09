// the `errorMessage` of an Authorization API error response, e.g. why a delete was refused (403 / 409)
export default function errorMessageOf(e: any): string {
    try {
        const errorMessage = JSON.parse(e?.message)?.errorMessage;
        if (typeof errorMessage === "string" && errorMessage) {
            return errorMessage;
        }
    } catch (parseError) {
        // not a JSON error response
    }
    return `${e}`;
}
