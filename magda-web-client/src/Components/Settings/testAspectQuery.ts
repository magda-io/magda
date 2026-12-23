/**
 * Test stand-in for `api-clients/RegistryApis`'s AspectQuery: the real module
 * pulls in typescript-common's SQL helpers, which jest can't load from here.
 */
export enum AspectQueryOperators {
    "!=" = ":!",
    patternMatch = ":?",
    arrayContains = ":<|",
    arrayNotContains = ":!<|"
}

export class AspectQuery {
    constructor(
        public path: string,
        public operator: AspectQueryOperators,
        public value: string | number | boolean,
        public isAndQuery: boolean = true
    ) {}
}
