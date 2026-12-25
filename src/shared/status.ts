/** What the server status page and the extension tell each other. */

export type Listed = "processList" | "variableList" | "statusList";
export type StatusView = "dashBoard" | Listed;
/** `rate`: counts since the server started, shown as how many per second. */
export interface Chart { title: string; unit: string; series: { id: string; label: string }[]; rate?: boolean }
export type Ending = "query" | "session";
export interface ServerInfo { dbType: string; host?: string; views: StatusView[]; charts: Chart[]; /** What can be ended. */ ends: Ending[] }
export interface Listing { fields: { name: string }[]; rows: Record<string, unknown>[] }
export interface Counts { at: number; values: Record<string, number> }
/** One moment: the value of every series. */
export interface Sample { time: string; values: Record<string, number> }

/** What a chart shows of two polls: how it is now, or how fast it went up between them. */
export function sampleOf(before: Counts, now: Counts, charts: readonly Chart[]): Sample {
    const seconds = Math.max(now.at - before.at, 1) / 1000;
    const values = charts.flatMap(({ series, rate }) => series.filter(({ id }) => id in now.values)
        .map(({ id }): [string, number] => [id, rate ? Math.max(0, now.values[id] - (before.values[id] ?? now.values[id])) / seconds : now.values[id]]));
    return { time: new Date(now.at).toLocaleTimeString(), values: Object.fromEntries(values) };
}
