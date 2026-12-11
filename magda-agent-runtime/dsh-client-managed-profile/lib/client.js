(() => {
    const MANAGED_STYLE_ID = "magda-managed-dsh-profile";

    function installManagedChrome() {
        let style = document.getElementById(MANAGED_STYLE_ID);
        const createdStyle = !style;
        if (!style) {
            style = document.createElement("style");
            style.id = MANAGED_STYLE_ID;
            document.head.appendChild(style);
        }
        style.textContent = `
        /* Keep DSH's native Session navigation and Search, but hide the
           deployment-owned Automation panel and filesystem-workspace controls. */
        button[aria-label="Choose workspace"],
        button[aria-label="Add workspace"],
        button[aria-label="View options"],
        button[aria-label="Automation tasks"] {
            display: none !important;
        }

        .magda-dsh-brand-mark {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            box-sizing: border-box;
            border-radius: 6px;
            background: #30384d;
            color: #fff;
            font-size: 13px;
            font-weight: 700;
            line-height: 1;
        }

        .magda-dsh-hero-brand-mark {
            width: 34px;
            height: 34px;
            border-radius: 8px;
            font-size: 16px;
        }

        .magda-dsh-hero-title.magda-dsh-hero-title {
            flex-direction: column;
            align-items: flex-start;
            gap: 2px;
        }

        .magda-dsh-hero-subtitle {
            color: var(--dsw-alias-label-secondary);
            font-size: 13px;
            font-weight: 400;
            line-height: 20px;
        }

        @media (max-width: 360px) {
            .magda-dsh-hero-subtitle {
                font-size: 12px;
                line-height: 18px;
            }
        }

        .magda-dsh-hero-help {
            color: var(--dsw-alias-label-secondary);
            font-size: 13px;
            font-weight: 400;
            line-height: 1.5;
            text-align: center;
        }
        .magda-dsh-hero-help summary { cursor: pointer; }
        .magda-dsh-hero-help-content {
            box-sizing: border-box;
            max-block-size: min(224px, max(48px, calc(100dvh - 320px)));
            margin-block-start: 8px;
            padding: 0 8px;
            overflow-y: auto;
            overscroll-behavior: contain;
            scrollbar-gutter: stable;
            overflow-wrap: anywhere;
            text-align: left;
        }
        .magda-dsh-hero-help-content:focus-visible {
            outline: 2px solid var(--dsw-alias-state-business-primary, #1372b9);
            outline-offset: 2px;
        }
        .magda-dsh-hero-help-content p { margin: 0 0 8px; }
        .magda-dsh-hero-help-content p:last-child { margin-bottom: 0; }

        @media (max-height: 480px) {
            /* The native scroll area centers blank content. Safe alignment keeps
               overflowing welcome/help/composer content reachable from its top. */
            [data-conversation-scroll]:has(.magda-dsh-hero-help) {
                justify-content: safe center;
            }
        }

        .magda-dsh-brand-name {
            overflow: hidden;
            color: var(--dsw-alias-label-primary);
            font-weight: 600;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
    `;

        // Existing deployment-owned destructive workspace menu filtering only.
        // Hero branding is composed through native slots, never DOM text scans.
        const applyManagedDom = () => {
            for (const item of document.querySelectorAll('[role="menuitem"]')) {
                if (
                    item instanceof HTMLElement &&
                    item.textContent?.trim() === "Delete workspace"
                ) {
                    item.style.display = "none";
                }
            }
        };

        applyManagedDom();
        const observer = new MutationObserver(applyManagedDom);
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true
        });

        return () => {
            observer.disconnect();
            if (createdStyle) {
                style.remove();
            }
        };
    }

    window.__ModuleLoader__.load({
        id: "@magda/dsh-client-managed-profile",
        factory(require) {
            const { jsx, jsxs } = require("react/jsx-runtime");
            const isLiteEmbed = () => {
                const query = new URLSearchParams(
                    window.location?.search || ""
                );
                return (
                    window.parent !== window &&
                    query.get("view") === "chat" &&
                    /^[A-Za-z0-9_-]{16,128}$/.test(query.get("bridge") || "")
                );
            };
            const hiddenCommands = new Set(["permission"]);
            const EmptySlot = () => null;
            const AgentWorkspaceBrandMark = ({ size }) =>
                jsx("span", {
                    "aria-hidden": true,
                    className: "magda-dsh-brand-mark",
                    style: { width: size, height: size },
                    children: "M"
                });
            const AgentWorkspaceHeroBrandMark = () =>
                jsx("span", {
                    "aria-hidden": true,
                    className: "magda-dsh-brand-mark magda-dsh-hero-brand-mark",
                    children: "M"
                });
            const AgentWorkspaceHeroTitle = ({ className }) =>
                isLiteEmbed()
                    ? jsxs("span", {
                          className: `${className || ""} magda-dsh-hero-title`,
                          children: [
                              jsx("span", {
                                  role: "heading",
                                  "aria-level": 1,
                                  children: "Chat to Magda"
                              }),
                              jsx("span", {
                                  className: "magda-dsh-hero-subtitle",
                                  children: "Powered by Magda Agent Workspace"
                              })
                          ]
                      })
                    : jsx("span", {
                          className,
                          children: jsx("span", { children: "Agent Workspace" })
                      });
            const AgentWorkspaceHeroHelp = () =>
                isLiteEmbed()
                    ? jsx("div", {
                          className: "magda-dsh-hero-help",
                          children: jsxs("details", {
                              children: [
                                  jsx("summary", {
                                      children: "About Magda Agent Workspace"
                                  }),
                                  jsxs("div", {
                                      className: "magda-dsh-hero-help-content",
                                      role: "region",
                                      "aria-label":
                                          "Magda Agent Workspace features",
                                      tabIndex: 0,
                                      children: [
                                          jsxs("p", {
                                              children: [
                                                  jsx("strong", {
                                                      children:
                                                          "Context-aware assistance: "
                                                  }),
                                                  "Chat to Magda is aware of the catalogue page you're viewing, allowing it to provide more relevant answers."
                                              ]
                                          }),
                                          jsxs("p", {
                                              children: [
                                                  jsx("strong", {
                                                      children:
                                                          "Shared workspace: "
                                                  }),
                                                  "Continue your conversations and access your files in Magda Agent Workspace."
                                              ]
                                          }),
                                          jsxs("p", {
                                              children: [
                                                  jsx("strong", {
                                                      children:
                                                          "Automatic pause and resume: "
                                                  }),
                                                  "Your workspace pauses after inactivity. Resume to continue your saved conversations and work."
                                              ]
                                          }),
                                          jsxs("p", {
                                              children: [
                                                  jsx("strong", {
                                                      children:
                                                          "Temporary workspace: "
                                                  }),
                                                  "Signing out removes your workspace, including its conversations and local files. Export or download important results, or publish them to durable storage, before signing out. Saving another file inside this temporary workspace does not preserve it."
                                              ]
                                          })
                                      ]
                                  })
                              ]
                          })
                      })
                    : null;
            const AgentWorkspaceBrandName = () =>
                jsx("span", {
                    className: "magda-dsh-brand-name",
                    children: "Agent Workspace"
                });

            return {
                inject: ["commandUi", "slots"],

                /**
                 * Removes host commands that remain necessary for enforcement but
                 * must not be selectable in Magda's deployment-managed composer UI.
                 * It also composes the supported DSH sidebar slots instead of
                 * replacing the sidebar or disabling the Settings service.
                 */
                apply(ctx) {
                    ctx.effect(
                        () => installManagedChrome(),
                        "managed profile: Magda chrome"
                    );

                    ctx.slots.inject("sidebar.brand.mark", () =>
                        ctx.slots.register(
                            { name: "sidebar.brand.mark", priority: -100 },
                            AgentWorkspaceBrandMark
                        )
                    );
                    ctx.slots.inject("conversation.hero.brand.mark", () =>
                        ctx.slots.register(
                            {
                                name: "conversation.hero.brand.mark",
                                priority: -100
                            },
                            AgentWorkspaceHeroBrandMark
                        )
                    );
                    ctx.slots.inject("conversation.hero.brand.title", () =>
                        ctx.slots.register(
                            {
                                name: "conversation.hero.brand.title",
                                priority: -100
                            },
                            AgentWorkspaceHeroTitle
                        )
                    );
                    ctx.slots.inject("conversation.hero.description", () =>
                        ctx.slots.register(
                            {
                                name: "conversation.hero.description",
                                priority: -100
                            },
                            AgentWorkspaceHeroHelp
                        )
                    );
                    ctx.slots.inject("sidebar.brand.name", () =>
                        ctx.slots.register(
                            { name: "sidebar.brand.name", priority: -100 },
                            AgentWorkspaceBrandName
                        )
                    );
                    // Hide only the Settings trigger. The DSH Settings service and
                    // its host-side enforcement remain mounted.
                    ctx.slots.inject("sidebar.settings", () =>
                        ctx.slots.register(
                            { name: "sidebar.settings", priority: -100 },
                            EmptySlot
                        )
                    );

                    ctx.inject(["commandUi"], (scope) => {
                        const commandUi = scope.get("commandUi");
                        if (!commandUi) {
                            throw new Error(
                                "managed profile: commandUi service unavailable"
                            );
                        }

                        const candidates = commandUi.candidates.bind(commandUi);
                        commandUi.candidates = async (...args) =>
                            (await candidates(...args)).filter(
                                (candidate) =>
                                    !hiddenCommands.has(candidate.name)
                            );

                        return () => {
                            commandUi.candidates = candidates;
                        };
                    });
                }
            };
        }
    });
})();
