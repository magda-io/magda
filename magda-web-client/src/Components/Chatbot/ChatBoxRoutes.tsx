import React, { FunctionComponent } from "react";
import ChatBoxLaunchButton from "./ChatBoxLaunchButton";
import { Route } from "react-router-dom";
import { config } from "../../config";
import { findChatbotRoute } from "./chatbotRoutes";

const ChatBoxRoutes: FunctionComponent = () => (
    <>
        {config?.enableChatbot && !config.useAgentWorkspaceForChatbot ? (
            <Route
                render={({ location }) => {
                    const route = findChatbotRoute(location.pathname, "legacy");
                    // One unkeyed Route preserves the launcher instance while
                    // retaining the original specific route match/params.
                    return route ? (
                        <Route {...route} component={ChatBoxLaunchButton} />
                    ) : null;
                }}
            />
        ) : null}
    </>
);

export default ChatBoxRoutes;
