"use strict";
import * as vscode from "vscode";
import { Node } from "../model/interface/node";
import { Constants } from "./constants";
import { join } from "path";
import { services } from "@/model/interface/services";

export class Global {

    public static context: vscode.ExtensionContext;
    private static mysqlStatusBarItem: vscode.StatusBarItem;

    public static getExtPath(...paths: string[]) {
        return join(Global.context.extensionPath, ...paths)
    }

    /** Hidden when no database is active. */
    public static updateStatusBarItems(activeConnection?: Node) {
        if (!activeConnection) return Global.mysqlStatusBarItem?.hide();
        if (!Global.mysqlStatusBarItem) {
            Global.mysqlStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
            Global.mysqlStatusBarItem.command = 'corvusDB.db.active';
            Global.mysqlStatusBarItem.tooltip = 'Active database. Click to change it.';
        }
        Global.mysqlStatusBarItem.show();
        Global.mysqlStatusBarItem.text = Global.getStatusBarItemText(activeConnection);
        const color = { production: "statusBarItem.errorBackground", staging: "statusBarItem.warningBackground" }[services.guard.policyOf(activeConnection).environment as string];
        Global.mysqlStatusBarItem.backgroundColor = color && new vscode.ThemeColor(color);
    }

    private static getStatusBarItemText(activeConnection: Node): string {
        const { connectionOf, policyOf, labelOf } = services.guard, connection = connectionOf(activeConnection), { environment, readOnly } = policyOf(activeConnection);
        const database = [activeConnection.database, activeConnection.schema].filter(Boolean).join(".");
        return `$(server) ${connection.label}` + (database ? ` $(database) ${database}` : "") + (environment ? ` ${labelOf(environment)}` : "") + (readOnly ? " $(lock)" : "") + (connection.disable ? " (closed)" : "");
    }

    /**
     * get configuration from vscode setting.
     * @param key config key
     */
    public static getConfig<T>(key: string,defaultValue?:any): T {
        return vscode.workspace.getConfiguration(Constants.CONFIG_PREFIX).get<T>(key,defaultValue);
    }

    /**
     * update mysql config for vscode.
     * @param name  config name
     * @param value config value 
     */
    public static async updateConfig(name: string, value: any) {
        await vscode.workspace.getConfiguration(Constants.CONFIG_PREFIX).update(name, value, true)
    }

}