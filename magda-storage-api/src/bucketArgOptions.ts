/**
 * The storage API's bucket arguments. `string: true` keeps a bucket name
 * that looks like a number (e.g. `1234`, `1e3`) a string: yargs would
 * otherwise parse it as one.
 */
export const bucketArgOptions = {
    defaultBuckets: {
        describe: "Buckets to create on startup.",
        type: "array",
        string: true,
        default: ["magda-datasets"]
    },
    defaultDatasetBucket: {
        describe:
            "The bucket dataset files are stored in (`global.defaultDatasetBucket`). " +
            "Reported to clients by GET /v0/storage/config.",
        type: "string",
        default: "magda-datasets"
    }
} as const;
