import React, {
    lazy,
    Suspense,
    useCallback,
    useEffect,
    useRef,
    useState
} from "react";
import { useLocation } from "react-router-dom";
import { useSelector } from "react-redux";
import { StateType } from "../../reducers/reducer";
import { config } from "../../config";
import ButtonToolbar from "rsuite/ButtonToolbar";
import IconButton from "rsuite/IconButton";
import Loader from "rsuite/Loader";
import { BsChatRightDotsFill } from "react-icons/bs";
import { canAccessAgentWorkspace } from "../Settings/agentWorkspaceAccess";
import { matchesChatbotRoute } from "./chatbotRoutes";
import {
    createWorkspaceOpeningPreparation,
    WorkspaceOpeningPreparation
} from "../Settings/agentWorkspaceOpeningPreparation";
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
    const [opening, setOpening] = useState<{
        userId: string;
        preparation: WorkspaceOpeningPreparation;
    }>();
    const openingRef = useRef<typeof opening>();
    const close = useCallback(() => {
        openingRef.current?.preparation.invalidate();
        openingRef.current = undefined;
        setOpening(undefined);
    }, []);
    useEffect(() => () => openingRef.current?.preparation.invalidate(), []);
    const previousUser = useRef(user?.id);
    const eligible =
        config.enableChatbot &&
        config.useAgentWorkspaceForChatbot &&
        config.featureFlags.agentWorkspace &&
        !isSigningOut &&
        canAccessAgentWorkspace(user) &&
        matchesChatbotRoute(location.pathname, "agent");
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
            close();
        }
        if (!eligible) close();
    }, [eligible, user?.id, isSigningOut, close]);
    if (!eligible) return null;
    return (
        <div className="magda-chat-box-outer-container">
            <ButtonToolbar className="launch-button">
                <IconButton
                    appearance="primary"
                    icon={<BsChatRightDotsFill />}
                    onClick={() => {
                        // Repeated clicks while open are not another resource intent.
                        if (openingRef.current) return;
                        const next = {
                            userId: user.id,
                            preparation: createWorkspaceOpeningPreparation()
                        };
                        openingRef.current = next;
                        setOpening(next);
                    }}
                >
                    <span className="heading">Chat to Magda</span>
                </IconButton>
            </ButtonToolbar>
            {opening && opening.userId === user.id ? (
                <Suspense
                    fallback={<Loader content="Loading Chat to Magda…" />}
                >
                    <AgentChatBox
                        key={user.id}
                        userId={user.id}
                        openingPreparation={opening.preparation}
                        onClose={close}
                    />
                </Suspense>
            ) : null}
        </div>
    );
}
