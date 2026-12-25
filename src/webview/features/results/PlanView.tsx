import { useState } from "react";
import { flatten, type PlanNode } from "@/shared/plan";
import { toHost } from "../../app/host";
import { useAppDispatch } from "../../app/store";
import { Button, Icon } from "../../ui";
import { cx } from "../../ui/cx";
import type { Plan } from "./slice";

const short = (value?: number) => value == null ? "" : value.toLocaleString(undefined, value < 10 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: 0 });
const levels = (nodes: readonly PlanNode[], depth = 0): { node: PlanNode; depth: number }[] => nodes.flatMap(node => [{ node, depth }, ...levels(node.children, depth + 1)]);

/** The steps of a query. What is further in happens first. */
export function PlanView({ plan: { nodes, raw }, tab }: { plan: Plan; tab: string }) {
    const dispatch = useAppDispatch(), [original, setOriginal] = useState(false);
    const all = flatten(nodes), asText = original || !nodes.length, ran = all.some(({ actual }) => actual != null), timed = all.some(({ ms }) => ms != null), scans = [...new Set(all.filter(({ scan }) => scan).map(({ target, title }) => target ?? title))];
    const rows = all.some(node => node.rows != null), costs = all.some(({ cost }) => cost != null);
    return (
        <section className="plan" tabIndex={0}>
            <header>
                {!nodes.length ? <span className="muted">As the server says it</span> : scans.length ? <span className="scans"><Icon name="warning" /> Reads every row of {scans.join(", ")}. On a large table an index on the columns of the condition avoids that.</span> : <span className="muted">No full table scan that the server tells of.</span>}
                <span className="spacer" />
                {nodes.length > 0 && <Button onClick={() => setOriginal(!original)}>{original ? "Show the steps" : "As the server says it"}</Button>}
                <Button icon="copy" onClick={() => dispatch(toHost("copy", raw, tab))}>Copy</Button>
            </header>
            {asText ? <pre>{raw}</pre> : (
                <table>
                    <thead><tr><th>Step</th>{rows && <th className="number" title="How many rows the server expects">{ran ? "Rows expected" : "Rows"}</th>}{ran && <th className="number" title="How many rows there were, in all rounds together">Actual rows</th>}{timed && <th className="number" title="In all rounds together. It includes the steps below, on most servers">Time</th>}{costs && <th className="number" title="In units of the server. It includes the steps below, on most servers">Cost</th>}</tr></thead>
                    <tbody>
                        {levels(nodes).map(({ node, depth }, i) => (
                            <tr key={i} className={cx(node.scan && "scan")} aria-level={depth + 1}>
                                <td style={{ paddingLeft: 10 + depth * 20 }}>
                                    <span>{node.scan && <span title="Reads every row"><Icon name="warning" /></span>}<strong>{node.title}</strong>{node.target && <code>{node.target}</code>}</span>
                                    {node.notes.length > 0 && <small>{node.notes.join(" · ")}</small>}
                                </td>
                                {rows && <td className="number">{short(node.rows)}</td>}
                                {ran && <td className="number">{short(node.actual)}</td>}
                                {timed && <td className="number">{node.ms != null && `${short(node.ms)} ms`}</td>}
                                {costs && <td className="number">{short(node.cost)}</td>}
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </section>
    );
}
