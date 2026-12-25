import { window } from "vscode";
import { WorkState } from "@/common/state";
import { CacheKey } from "@/common/constants";
import { isList, parametersIn, type Values } from "@/shared/parameters";

const KEPT = 200;

/** Asks for what is left open in a query, with the last values filled in. `known` ones are not asked for. Undefined when it was dismissed. */
export async function askFor(sql: string, dbType: string, known: Values = {}): Promise<Values | undefined> {
    const names = parametersIn(sql, dbType), open = names.filter(name => !(name in known));
    const before = WorkState.get<Values>(CacheKey.PARAMETERS, {}), values: Values = { ...known };
    for (const [i, name] of open.entries()) {
        const value = await window.showInputBox({
            title: open.length > 1 ? `Value ${i + 1} of ${open.length}` : "Value", value: before[name], ignoreFocusOut: true,
            prompt: `:${name} — ${isList(sql, name, dbType) ? "several values, with commas between them" : "a number, true, false and null are sent as they are, anything else as text"}. Quotes make it text: '42'.`,
        });
        if (value === undefined) return undefined;
        values[name] = value;
    }
    if (open.length) {
        const kept = Object.entries({ ...before }).filter(([name]) => !open.includes(name)); // the latest at the end
        WorkState.update(CacheKey.PARAMETERS, Object.fromEntries([...kept, ...open.map(name => [name, values[name]])].slice(-KEPT)));
    }
    return values;
}
