import { Component, lazy, Suspense, useEffect, type ComponentType, type ReactNode } from "react";
import { Notice, Progress, Toasts } from "../ui";
import { toHost } from "./host";
import { useAppDispatch, useAppSelector } from "./store";

const PAGES: Record<string, ComponentType> = {
    connect: lazy(() => import("../features/connect/ConnectPage")),
    results: lazy(() => import("../features/results/ResultsPage")),
    design: lazy(() => import("../features/design/DesignPage")),
    structDiff: lazy(() => import("../features/structDiff/StructDiffPage")),
    diagram: lazy(() => import("../features/diagram/DiagramPage")),
    forward: lazy(() => import("../features/forward/ForwardPage")),
    status: lazy(() => import("../features/status/StatusPage")),
    keyView: lazy(() => import("../features/redis/KeyPage")),
    terminal: lazy(() => import("../features/redis/RedisTerminalPage")),
    redisStatus: lazy(() => import("../features/redis/RedisStatusPage")),
    sshTerminal: lazy(() => import("../features/sshTerminal/SshTerminalPage")),
    tools: lazy(() => import("../features/tools/ToolsPage")),
};

export function App() {
    const { page, visit } = useAppSelector(state => state.route);
    const Page = page ? PAGES[page] : undefined;
    return (
        <ErrorBoundary key={visit}>
            <Suspense fallback={<Progress />}>
                {Page && <><Page /><Mounted page={page!} /></>}
            </Suspense>
            <Toasts />
        </ErrorBoundary>
    );
}

/** Asks for the page's data, once the page is loaded and listens. */
function Mounted({ page }: { page: string }) {
    const dispatch = useAppDispatch();
    useEffect(() => { dispatch(toHost(`route-${page}`)); }, [dispatch, page]);
    return null;
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
    state: { error?: Error } = {};
    static getDerivedStateFromError(error: Error) { return { error }; }
    render() {
        return this.state.error ? <Notice kind="error">This page failed: {this.state.error.message}</Notice> : this.props.children;
    }
}
