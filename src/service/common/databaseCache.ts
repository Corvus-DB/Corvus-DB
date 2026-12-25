import { GlobalState, WorkState } from "@/common/state";
import { TreeItemCollapsibleState } from "vscode";
import { CacheKey, ModelType } from "../../common/constants";
import { SchemaNode } from "../../model/database/schemaNode";
import { Node } from "../../model/interface/node";

const isConnection = ({ contextValue }: Node) => /connection$/i.test(contextValue);

export class DatabaseCache {

    private static cache = { database: {} };
    private static childCache = {};
    private static globalCollpaseState: { key?: TreeItemCollapsibleState };
    private static workspaceCollpaseState: { key?: TreeItemCollapsibleState };
    /** Not remembered: a window starts without connecting to anything. */
    private static connectionState: { [uid: string]: TreeItemCollapsibleState } = {};

    /**
     * get element current collapseState or default collapseState
     * @param element 
     */
    public static getElementState(element?: Node) {

        const contextValue = element.contextValue;
        if (!contextValue || contextValue == ModelType.COLUMN || contextValue == ModelType.INFO || contextValue == ModelType.FUNCTION
            || contextValue == ModelType.TRIGGER || contextValue == ModelType.PROCEDURE || contextValue == ModelType.USER
            || contextValue == ModelType.DIAGRAM || contextValue == ModelType.EVENT || contextValue == ModelType.SEQUENCE || contextValue == ModelType.ES_COLUMN || contextValue == ModelType.COLUMN
        ) {
            return TreeItemCollapsibleState.None;
        }

        if (isConnection(element)) return this.connectionState[element.uid] ?? TreeItemCollapsibleState.Collapsed;

        const collpaseState = element.global === false ? this.workspaceCollpaseState : this.globalCollpaseState;

        if (element.uid && collpaseState[element.uid]) {
            return collpaseState[element.uid];
        } else if ([ModelType.TABLE_GROUP, ModelType.CONNECTION_GROUP, ModelType.FAVORITES].includes(contextValue as ModelType)) {
            return TreeItemCollapsibleState.Expanded;
        } else {
            return TreeItemCollapsibleState.Collapsed;
        }

    }


    /**
     * update tree node collapseState
     * @param element 
     * @param collapseState 
     */
    public static storeElementState(element?: Node, collapseState?: TreeItemCollapsibleState) {

        if (element.contextValue == ModelType.COLUMN || element.contextValue == ModelType.INFO) {
            return;
        }

        if (isConnection(element)) {
            this.connectionState[element.uid] = collapseState;
        } else if (element.global === false) {
            this.workspaceCollpaseState[element.uid] = collapseState;
            WorkState.update(CacheKey.DATABASE_SATE, this.workspaceCollpaseState);
        } else {
            this.globalCollpaseState[element.uid] = collapseState;
            GlobalState.update(CacheKey.DATABASE_SATE, this.globalCollpaseState);
        }

    }

    /**
     * cache init, Mainly initializing context object
     */
    public static initCache() {
        this.globalCollpaseState = GlobalState.get(CacheKey.DATABASE_SATE, {});
        this.workspaceCollpaseState = WorkState.get(CacheKey.DATABASE_SATE, {});
    }

    public static clearCache() {
        this.childCache = {}
        this.cache.database = {}
    }


    public static setChildCache(uid: string, tableNodeList: Node[]) {
        this.childCache[uid] = tableNodeList;
    }

    public static clearChildCache(key: string) {
        for (const uid of Object.keys(this.childCache)) if (uid.startsWith(`${key}@@`)) delete this.childCache[uid];
    }

    public static getChildCache<T extends Node>(uid: string): T[] {
        return this.childCache[uid];
    }

    /**
     * clear database data for connection
     * @param connectionid 
     */
    public static clearDatabaseCache(connectionid: string) {
        if (connectionid) {
            for (const id of Object.keys(this.cache.database)) if (id == connectionid || id.startsWith(`${connectionid}@`)) delete this.cache.database[id];
        }
    }

    public static setSchemaListOfConnection(connectionid: string, DatabaseNodeList: Node[]) {
        this.cache.database[connectionid] = DatabaseNodeList;
    }

    public static getSchemaListOfConnection(connectcionid: string): SchemaNode[] {
        if (this.cache.database[connectcionid]) {
            return this.cache.database[connectcionid];
        } else {
            return null;
        }
    }



}
