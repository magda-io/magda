import fetch from "cross-fetch";
import { config } from "../config";
import { actionTypes } from "../constants/ActionTypes";
import { FetchError } from "../types";
import { FacetAction, FacetSearchJson } from "../helpers/datasetSearch";
import { resolveRegionMappingUrls } from "../helpers/regionTileUrl";

export function requestRegionMapping(): FacetAction {
    return {
        type: actionTypes.REQUEST_REGION_MAPPING
    };
}

export function receiveRegionMapping(json: any): FacetAction {
    return {
        type: actionTypes.RECEIVE_REGION_MAPPING,
        json: json
    };
}

export function requestRegionMappingError(error: FetchError): FacetAction {
    return {
        type: actionTypes.REQUEST_REGION_MAPPING_ERROR,
        error
    };
}

export function fetchRegionMapping() {
    return (dispatch: Function) => {
        dispatch(requestRegionMapping());
        const requestUrl = config.searchApiBaseUrl + "region-types";
        // the URL the mapping actually came from: relative tile templates are
        // paths on its origin
        let apiUrl = requestUrl;
        try {
            apiUrl = new URL(requestUrl, document.baseURI).href;
        } catch (e) {}
        return fetch(requestUrl, config.commonFetchRequestOptions)
            .then((response) => {
                if (response.status === 200) {
                    if (response.url) {
                        apiUrl = response.url;
                    }
                    return response.json();
                }
                let errorMessage = response.statusText;
                if (!errorMessage)
                    errorMessage = "Failed to retrieve network resource.";
                throw new Error(errorMessage);
            })
            .then((json: FacetSearchJson) => {
                return dispatch(
                    receiveRegionMapping(resolveRegionMappingUrls(json, apiUrl))
                );
            })
            .catch((error) =>
                dispatch(
                    requestRegionMappingError({
                        title: error.name,
                        detail: error.message
                    })
                )
            );
    };
}
