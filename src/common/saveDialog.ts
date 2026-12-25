import { homedir } from "os";
import { dirname, join } from "path";
import { Uri, window, workspace, type SaveDialogOptions } from "vscode";
import { GlobalState } from "./state";

export const LAST_FOLDER = "corvusDB.lastFolder";

/** Asks where to save a file, in the folder of the last one. */
export async function askWhereToSave(name: string, options: Omit<SaveDialogOptions, "defaultUri"> = {}): Promise<Uri | undefined> {
    const folder = GlobalState.get<string>(LAST_FOLDER) ?? workspace.workspaceFolders?.[0]?.uri.fsPath ?? homedir();
    const target = await window.showSaveDialog({ ...options, defaultUri: Uri.file(join(folder, name.replace(/[\\/:]/g, "_"))) });
    if (target) await GlobalState.update(LAST_FOLDER, dirname(target.fsPath));
    return target;
}
