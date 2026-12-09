import React, { FunctionComponent, useState, useRef, useCallback } from "react";
import { useSelector } from "react-redux";
import { withRouter, match } from "react-router-dom";
import { Location, History } from "history";
import "./main.scss";
import "./OrgUnitsPage.scss";
import SideNavigation from "./SideNavigation";
import Breadcrumb from "./Breadcrumb";
import {
    getRootNode,
    getOrgUnitById,
    getImmediateChildren,
    moveSubTree,
    deleteNode,
    deleteSubTree
} from "../../api-clients/OrgUnitApis";
import { useAsync } from "react-async-hook";
import Notification from "rsuite/Notification";
import { toaster } from "rsuite";
import Loader from "rsuite/Loader";
import Message from "rsuite/Message";
import Tree from "rsuite/Tree";
import { DropData } from "../../helpers/rsuiteTypes";
import Dropdown from "rsuite/Dropdown";
import { OrgUnit, User } from "reducers/userManagementReducer";
import { ItemDataType } from "../../helpers/rsuiteTypes";
import {
    MdFolder,
    MdCreateNewFolder,
    MdOutlinePageview,
    MdFolderSpecial,
    MdDeleteForever,
    MdEditNote
} from "react-icons/md";
import ViewOrgUnitPopUp, {
    RefType as ViewOrgUnitPopUpRefType
} from "./ViewOrgUnitPopUp";
import reportError from "../../helpers/reportError";
import OrgUnitFormPopUp, {
    RefType as OrgUnitFormPopUpRefType
} from "./OrgUnitFormPopUp";
import ConfirmDialog from "./ConfirmDialog";
import { getOrgUnitDeleteOptions } from "../../helpers/accessControlUtils";

interface ItemType extends ItemDataType {
    rawData: OrgUnit;
    isRootNode: boolean;
    children?: ItemType[];
}

type PropsType = {
    location: Location;
    history: History;
    match: match<{ userId: string }>;
};

/**
 * search in the in-memory tree data structure by node id.
 * Will return an object with refs to locate `node` & possible parent node.
 * If can't find the node, it will return an empty object.
 *
 * @param {ItemType[]} data
 * @param {string} nodeId
 * @return {*}  {{ node?: ItemType; parentNode?: ItemType }}
 */
function searchNodeByIdRecursive(
    nodeId: string,
    data?: ItemType[],
    parentNode?: ItemType
): { node?: ItemType; parentNode?: ItemType } {
    if (!data?.length) {
        return {};
    }
    for (let i = 0; i < data.length; i++) {
        const curNode = data[i];
        if (curNode?.rawData?.id === nodeId) {
            return {
                node: curNode,
                parentNode
            };
        }
        const result = searchNodeByIdRecursive(
            nodeId,
            curNode?.children,
            curNode
        );
        if (result?.node) {
            return result;
        }
    }
    return {};
}

// the `errorMessage` of an Authorization API error response, e.g. why a delete was refused (403 / 409)
function errorMessageOf(e: any): string {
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

// shown when deleting org units: resources keep the deleted org unit's id (#4017)
const RESOURCES_WARNING = `Datasets and other resources assigned to a deleted org unit are not deleted or reassigned: they keep its id.
            Access granted through the org unit (e.g. to managers of the org units above it) stops, and the resources can't be managed that way any more.
            A user with wider permissions, e.g. an administrator, can assign them to another org unit.`;

const OrgUnitsPage: FunctionComponent<PropsType> = (props) => {
    const userData = useSelector<any, User>(
        (state) => state?.userManagement?.user
    );
    const [data, setData] = useState<ItemType[]>([]);
    const searchNodeById = useCallback(
        (nodeId) => searchNodeByIdRecursive(nodeId, data),
        [data]
    );
    const [expandItemValues, setExpandItemValues] = useState<ItemDataType[]>(
        []
    );
    const viewDetailPopUpRef = useRef<ViewOrgUnitPopUpRefType>(null);
    const orgUnitFormRef = useRef<OrgUnitFormPopUpRefType>(null);
    //change this value to force the role data to be reloaded
    // eslint-disable-next-line
    const [dataReloadToken, setDataReloadToken] = useState<string>("");

    const [isDataLoading, setIsDataLoading] = useState<boolean>(false);

    /**
     * Re-read org units after a change to the tree, and update them in memory. A change shifts other
     * org units' `left` / `right`, which tell whether an org unit has org units below it (and so
     * whether it can be deleted), e.g. a parent whose last child was deleted becomes a leaf.
     * A failure is ignored: the server checks deletions anyway.
     */
    const refreshNodesData = async (nodeIds: (string | undefined)[]) => {
        for (const id of nodeIds) {
            if (!id) continue;
            try {
                const freshNode = await getOrgUnitById(id, true);
                const { node } = searchNodeById(id);
                if (freshNode && node) {
                    node.rawData = { ...node.rawData, ...freshNode };
                }
            } catch (e) {
                console.warn(`Failed to refresh org unit ${id}: ${e}`);
            }
        }
    };

    const getChildrenHandler = useCallback(
        async (activeNode) => {
            try {
                const nodes = await getImmediateChildren(
                    activeNode?.rawData?.id,
                    true
                );
                if (!nodes?.length) {
                    return [] as ItemType[];
                } else {
                    return nodes.map(nodeToTreeItem) as ItemType[];
                }
            } catch (e) {
                reportError(`Failed to retrieve org unit data: ${e}`);
                return [] as ItemType[];
            }
        },
        [data, expandItemValues]
    );

    const deleteNodeHandler = useCallback(
        (
            nodeId: string,
            nodeName: string,
            isRoot: boolean,
            constrained: boolean
        ) => {
            if (isRoot) {
                reportError("Cannot delete root node: " + nodeName);
                return;
            }
            ConfirmDialog.open({
                confirmMsg: `Please confirm the deletion of org unit "${nodeName}"?
            Only an org unit with no org units below it and no users assigned to it can be deleted${
                constrained ? ", and only below your own org unit" : ""
            }. ${RESOURCES_WARNING}`,
                confirmHandler: async () => {
                    try {
                        if (!nodeId) {
                            throw new Error("Invalid empty org unit id!");
                        }
                        const { parentNode } = searchNodeById(nodeId);
                        if (!parentNode) {
                            throw new Error(
                                "Cannot refresh in-memory data. Cannot locate parentNode of node:" +
                                    nodeName
                            );
                        }
                        // the server deletes only an org unit with no org units below it
                        await deleteNode(nodeId);
                        parentNode.children = (
                            parentNode?.children || []
                        ).filter((item) => item.rawData.id !== nodeId);
                        // if the deleted node was expanded, remove it from setExpandItemValues as well
                        setExpandItemValues((itemValues) =>
                            itemValues.filter(
                                (item) => item !== (nodeId as any)
                            )
                        );
                        // the parent may have become a leaf
                        await refreshNodesData([parentNode.rawData.id]);
                        setData((data) => [...data]);
                    } catch (e) {
                        reportError(
                            `Failed to delete the node: ${errorMessageOf(e)}`
                        );
                    }
                }
            });
        },
        // eslint-disable-next-line
        [data, expandItemValues]
    );

    const deleteSubTreeHandler = useCallback(
        (
            nodeId: string,
            nodeName: string,
            isRoot: boolean,
            constrained: boolean
        ) => {
            if (isRoot) {
                reportError(
                    "Cannot delete sub tree that includes the root node: " +
                        nodeName
                );
                return;
            }
            ConfirmDialog.open({
                confirmMsg: `Please confirm the deletion of org unit sub tree starting with org unit "${nodeName}"?
                All org units in the sub tree will be deleted. It can be deleted only if no users are assigned to any of them${
                    constrained ? ", and only below your own org unit" : ""
                }.
                ${RESOURCES_WARNING}`,
                confirmHandler: async () => {
                    try {
                        if (!nodeId) {
                            throw new Error("Invalid empty org unit id!");
                        }
                        const {
                            node: currentNode,
                            parentNode
                        } = searchNodeById(nodeId);
                        if (!parentNode || !currentNode) {
                            throw new Error(
                                "Cannot refresh in-memory data. Cannot locate node or parentNode of node:" +
                                    nodeName
                            );
                        }
                        await deleteSubTree(nodeId);
                        parentNode.children = parentNode?.children?.filter(
                            (item) => item.rawData.id !== nodeId
                        );
                        // the parent may have become a leaf
                        await refreshNodesData([parentNode.rawData.id]);
                        setData((data) => [...data]);
                        setExpandItemValues((itemValues) =>
                            itemValues.filter(
                                (item) => item !== (nodeId as any)
                            )
                        );
                    } catch (e) {
                        reportError(
                            `Failed to delete the sub tree: ${errorMessageOf(
                                e
                            )}`
                        );
                    }
                }
            });
        },
        [data]
    );

    const addNodeHandler = useCallback(
        async (newNode, newNodeId, parentNodeId) => {
            // when edit, newNodeId should be undefined
            if (!parentNodeId) {
                reportError(
                    "Cannot update in memory tree data after the new node creation: parentNodeId is undefined"
                );
                return;
            }
            const { node: parentNode } = searchNodeById(parentNodeId);
            if (!parentNode) {
                reportError(
                    "Cannot update in memory tree data after the new node creation: cannot locate parent node with ID: " +
                        parentNodeId
                );
                return;
            }
            if (expandItemValues.indexOf(parentNode.rawData.id as any) !== -1) {
                // parent node has been expanded
                if (!parentNode?.children?.length) {
                    parentNode.children = [];
                }
                parentNode.children = [
                    ...(parentNode.children as ItemType[]),
                    nodeToTreeItem(newNode)
                ];
            } else {
                // parent node has been not been expanded yet
                //setIsDataLoading(true);
                const nodes = await getChildrenHandler(parentNode);
                setExpandItemValues((itemValues) =>
                    itemValues.concat([parentNode.rawData.id])
                );
                parentNode.children = nodes;
            }
            await refreshNodesData([parentNode.rawData.id]);
            setData((data) => [...data]);
        },
        [data, expandItemValues, getChildrenHandler]
    );

    const renderTreeNode = (nodeData: ItemType) => {
        const node = nodeData.rawData;
        const isRoot = nodeData.isRootNode;
        // with an org unit ownership constraint: Delete only, on empty leaf org units below the user's own
        const deleteOptions = getOrgUnitDeleteOptions(
            node,
            !!isRoot,
            !!nodeData.children?.length,
            userData
        );
        return (
            <Dropdown
                title={<span className="node-title">{node.name}</span>}
                trigger={["click", "contextMenu"]}
                icon={isRoot ? <MdFolderSpecial /> : <MdFolder />}
            >
                <Dropdown.Item
                    icon={<MdCreateNewFolder />}
                    onClick={() => {
                        orgUnitFormRef?.current?.open(
                            undefined,
                            addNodeHandler,
                            node.id
                        );
                    }}
                >
                    <span className="node-dropdown-menu-item-text">New</span>
                </Dropdown.Item>
                <Dropdown.Item
                    icon={<MdEditNote />}
                    onClick={() =>
                        orgUnitFormRef?.current?.open(
                            node.id,
                            (newNode, newNodeId, parentNodeId) => {
                                // when edit, parentNodeId should be undefined
                                if (!newNodeId) {
                                    reportError(
                                        "Cannot update in memory tree data after the new node creation: newNodeId is undefined"
                                    );
                                    return;
                                }
                                const {
                                    node: nodeCurrentData
                                } = searchNodeById(newNodeId);
                                if (!nodeCurrentData) {
                                    reportError(
                                        "Cannot update in memory tree data after the new node creation: cannot locate node with ID: " +
                                            newNodeId
                                    );
                                    return;
                                }
                                nodeCurrentData.rawData = {
                                    ...nodeCurrentData.rawData,
                                    ...newNode
                                };
                                setData((data) => [...data]);
                            }
                        )
                    }
                >
                    <span className="node-dropdown-menu-item-text">Edit</span>
                </Dropdown.Item>
                <Dropdown.Item
                    icon={<MdOutlinePageview />}
                    onClick={() => viewDetailPopUpRef?.current?.open(node.id)}
                >
                    <span className="node-dropdown-menu-item-text">
                        View Details
                    </span>
                </Dropdown.Item>
                {deleteOptions.canDelete ? (
                    <Dropdown.Item
                        icon={<MdDeleteForever />}
                        onClick={() =>
                            deleteNodeHandler(
                                node.id,
                                node.name,
                                isRoot,
                                deleteOptions.constrained
                            )
                        }
                    >
                        <span className="node-dropdown-menu-item-text">
                            Delete
                        </span>
                    </Dropdown.Item>
                ) : null}
                {deleteOptions.canDeleteSubTree ? (
                    <Dropdown.Item
                        icon={<MdDeleteForever />}
                        onClick={() =>
                            deleteSubTreeHandler(
                                node.id,
                                node.name,
                                isRoot,
                                deleteOptions.constrained
                            )
                        }
                    >
                        <span className="node-dropdown-menu-item-text">
                            Delete Sub Tree
                        </span>
                    </Dropdown.Item>
                ) : null}
            </Dropdown>
        );
    };

    const nodeToTreeItem = (
        node: OrgUnit,
        isRootNode?: boolean | number
    ): ItemType => {
        const isRootNodeVal =
            typeof isRootNode === "boolean" ? isRootNode : false;
        return {
            value: node.id,
            rawData: node,
            isRootNode: isRootNodeVal,
            children: []
        } as ItemType;
    };

    const { result: userRootNode, loading: isUserRootNodeLoading } = useAsync(
        async (userData: User, dataReloadToken: string) => {
            try {
                if (userData?.orgUnit?.id) {
                    setData([nodeToTreeItem(userData.orgUnit, true)]);
                    return userData.orgUnit;
                }
                const rootNode: OrgUnit = await getRootNode(true);
                setData([nodeToTreeItem(rootNode, true)]);
                return rootNode;
            } catch (e) {
                toaster.push(
                    <Notification
                        type={"error"}
                        closable={true}
                        header="Error"
                    >{`Failed to retrieve user root node: ${e}`}</Notification>,
                    {
                        placement: "topEnd"
                    }
                );
                throw e;
            }
        },
        [userData, dataReloadToken]
    );

    const onDropHandler = useCallback(
        async (dragData: DropData<ItemType>, event) => {
            try {
                setIsDataLoading(true);
                const {
                    node: dragNode,
                    parentNode: dragNodeParentNode
                } = searchNodeById(dragData.dragNode.rawData.id);
                const { node: dropNode } = searchNodeById(
                    dragData.dropNode.rawData.id
                );
                if (!dragNodeParentNode || !dragNode || !dropNode) {
                    throw new Error(
                        "Cannot update in memory tree data after moving nodes. Cannot find drag node, drop node or drag node parent."
                    );
                }
                // we need to save dropNode's children before the move
                let dropNodeChildren: ItemType[];
                if (
                    expandItemValues.indexOf(dropNode?.rawData?.id as any) !==
                    -1
                ) {
                    // dropNode has already been expanded
                    dropNodeChildren = dropNode?.children?.length
                        ? dropNode.children
                        : [];
                } else {
                    // dropNode not yet expanded
                    // we manually expand it
                    dropNodeChildren = await getChildrenHandler(dropNode);
                }
                await moveSubTree(dragNode?.rawData?.id, dropNode?.rawData?.id);
                // remove dragNode from its parent
                dragNodeParentNode.children = dragNodeParentNode?.children?.filter(
                    (item) => item.rawData.id !== dragNode?.rawData?.id
                );

                dropNode.children = dropNodeChildren.concat([dragNode]);
                // the old parent may have become a leaf, and the new one isn't one any more
                await refreshNodesData([
                    dragNodeParentNode?.rawData?.id,
                    dropNode?.rawData?.id
                ]);
                setData((data) => data.concat([]));
                if (
                    expandItemValues.indexOf(dropNode?.rawData?.id as any) ===
                    -1
                ) {
                    // we need add drop node to the list as we've manually expanded it already
                    setExpandItemValues((itemValues) =>
                        itemValues.concat([dropNode?.rawData?.id])
                    );
                }
                setIsDataLoading(false);
            } catch (e) {
                setIsDataLoading(false);
                reportError(`Failed to move org unit: ${e}`);
            }
        },
        [data, expandItemValues]
    );

    return (
        <div className="flex-main-container setting-page-main-container org-units-page">
            <SideNavigation />
            <div className="main-content-container">
                <Breadcrumb items={[{ title: "Org Units" }]} />
                <OrgUnitFormPopUp ref={orgUnitFormRef} />
                <ViewOrgUnitPopUp ref={viewDetailPopUpRef} />
                {isDataLoading ? (
                    <Loader backdrop content="loading..." vertical />
                ) : null}
                {isUserRootNodeLoading ? (
                    <Loader content="Loading..." />
                ) : !userRootNode ? (
                    <Message showIcon type="warning">
                        Cannot locate the root node.
                    </Message>
                ) : (
                    <Tree
                        draggable
                        data={data}
                        expandItemValues={expandItemValues}
                        onExpand={(expandItemValues, activeNode, concat) => {
                            setExpandItemValues(expandItemValues);
                            console.log("expandItemValues: ", expandItemValues);
                            console.log("activeNode: ", activeNode);
                            console.log("data: ", data);
                        }}
                        getChildren={getChildrenHandler}
                        onDrop={onDropHandler as any}
                        renderTreeNode={renderTreeNode as any}
                    />
                )}
            </div>
        </div>
    );
};

export default withRouter(OrgUnitsPage);
