import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useSelector } from "react-redux";
import { StateType } from "../../reducers/reducer";
import { config } from "../../config";
import ButtonToolbar from "rsuite/ButtonToolbar";
import IconButton from "rsuite/IconButton";
import Loader from "rsuite/Loader";
import { BsChatRightDotsFill } from "react-icons/bs";
import { canAccessAgentWorkspace } from "../Settings/agentWorkspaceAccess";
import { isChatbotRoute } from "./agentCatalogueContext";
import "./ChatBoxLaunchButton.scss";
const AgentChatBox = lazy(() =>
    import(/* webpackChunkName: "magda-agent-chatbot" */ "./AgentChatBox")
);

/** One stable host outside route/footer branches. Merely rendering a launcher
 * never loads a runtime, polls its lifecycle or starts/resumes a sandbox.
 */
export default function AgentChatLauncher() {
    const location = useLocation();
    const { user, isSigningOut } = useSelector(
        (state: StateType) => state.userManagement
    );
    const [open, setOpen] = useState(false);
    const previousUser = useRef(user?.id);
    const eligible =
        config.enableChatbot &&
        config.useAgentWorkspaceForChatbot &&
        config.featureFlags.agentWorkspace &&
        !isSigningOut &&
        canAccessAgentWorkspace(user) &&
        isChatbotRoute(location.pathname);
    useEffect(() => {
        if (previousUser.current !== user?.id || isSigningOut) {
            if (previousUser.current) {
                try {
                    sessionStorage.removeItem(
                        `magda.agent-chat.session.${previousUser.current}`
                    );
                } catch (_) {
                    /* optional storage */
                }
            }
            previousUser.current = user?.id;
            setOpen(false);
        }
        if (!eligible) setOpen(false);
    }, [eligible, user?.id, isSigningOut]);
    if (!eligible) return null;
    return (
        <div className="magda-chat-box-outer-container">
            <ButtonToolbar className="launch-button">
                <IconButton
                    appearance="primary"
                    icon={<BsChatRightDotsFill />}
                    onClick={() => setOpen(true)}
                >
                    <span className="heading">Chat to Magda</span>
                </IconButton>
            </ButtonToolbar>
            {open ? (
                <Suspense
                    fallback={<Loader content="Loading Chat to Magda…" />}
                >
                    <AgentChatBox
                        key={user.id}
                        userId={user.id}
                        onClose={() => setOpen(false)}
                    />
                </Suspense>
            ) : null}
        </div>
    );
}
