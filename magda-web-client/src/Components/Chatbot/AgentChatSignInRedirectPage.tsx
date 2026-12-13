import React, { FunctionComponent } from "react";
import { Link, Redirect, useHistory, useLocation } from "react-router-dom";
import { useSelector } from "react-redux";
import { useAsync } from "react-async-hook";
import Loader from "rsuite/Loader";
import Message from "rsuite/Message";
import { StateType } from "../../reducers/reducer";
import { config } from "../../config";
import { canAccessAgentWorkspace } from "../Settings/agentWorkspaceAccess";
import {
    checkModelAccess,
    NoAccessHelpContent
} from "../Settings/NoModelAccessNotice";
import { chatReturnPath, chatSignInLocation } from "./agentChatSignIn";

/**
 * Landing route for the "Sign in to Chat to Magda" button. Auth plugins add
 * `result` (and `errorMessage` on failure) to this URL. A failed sign-in goes
 * back to the sign-in page, which returns here on the next attempt. A signed-in
 * account that can use Chat to Magda goes back to its page; otherwise this
 * page says which access is missing. It never opens the chat itself: opening
 * it starts a Workspace, which only a click on the launcher may do.
 */
const AgentChatSignInRedirectPage: FunctionComponent = () => {
    const location = useLocation();
    const history = useHistory();
    const params = new URLSearchParams(location.search);
    const returnPath = chatReturnPath(params.get("redirectTo")) ?? "/home";
    const { user, isFetchingWhoAmI } = useSelector(
        (state: StateType) => state.userManagement
    );
    const signedIn = !!user?.id;
    const workspaceAccess = canAccessAgentWorkspace(user);
    const chatEnabled =
        config.enableChatbot &&
        config.useAgentWorkspaceForChatbot &&
        config.featureFlags.agentWorkspace;
    // The answer names the account it was checked for: right after sign-in
    // the first render still holds the answer from before the account loaded.
    const modelAccess = useAsync(
        async () => ({
            userId: user?.id,
            noModel: signedIn && chatEnabled ? await checkModelAccess() : null
        }),
        [user?.id, chatEnabled]
    );
    const modelChecked =
        !modelAccess.loading &&
        (!!modelAccess.error || modelAccess.result?.userId === user?.id);

    if (params.get("result") === "failure" || (!isFetchingWhoAmI && !signedIn))
        return (
            <Redirect
                to={{
                    pathname: "/account",
                    state: {
                        signInError: params.get("errorMessage") || undefined,
                        redirectTo: history.createHref(
                            chatSignInLocation(returnPath)
                        )
                    }
                }}
            />
        );
    if (isFetchingWhoAmI || !modelChecked)
        return <Loader content="Checking your access to Chat to Magda…" />;
    // A failed model check is "unknown" (null): go on, and let the chat explain.
    const noModel = modelAccess.result?.noModel ?? null;
    if (!chatEnabled || (workspaceAccess && !noModel))
        return <Redirect to={returnPath} />;

    return (
        <div className="container">
            <h1>Chat to Magda isn't available for your account</h1>
            <Message showIcon type="warning" role="alert">
                <p>You're signed in, but your account is missing:</p>
                <ul>
                    {workspaceAccess ? null : (
                        <li>
                            <strong>Agent Workspace access.</strong> Chat to
                            Magda runs in your own Agent Workspace.
                        </li>
                    )}
                    {noModel ? (
                        <li>
                            <strong>LLM model access.</strong> No LLM access
                            profile lets your account use a model.
                        </li>
                    ) : null}
                </ul>
                {noModel ? (
                    <NoAccessHelpContent help={noModel.help} />
                ) : (
                    <p>Please contact your system administrator for access.</p>
                )}
            </Message>
            <p>
                <Link to={returnPath}>Back to the page you were on</Link>
            </p>
        </div>
    );
};

export default AgentChatSignInRedirectPage;
