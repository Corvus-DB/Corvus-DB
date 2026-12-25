import { existsSync } from "fs";
import { join } from "path";
import * as vscode from "vscode";
import { DatabaseType } from "@/shared/servers";
import { Constants } from "./constants";

const icons = new Map<DatabaseType, string | vscode.ThemeIcon>();

/** The logo in resources/servers, written by scripts/icons.mjs. */
export function serverIcon(type: DatabaseType): string | vscode.ThemeIcon {
    let icon = icons.get(type);
    if (!icon) {
        const path = join(Constants.RES_PATH, "servers", `${type}.svg`);
        icons.set(type, icon = existsSync(path) ? path : new vscode.ThemeIcon("server"));
    }
    return icon;
}
