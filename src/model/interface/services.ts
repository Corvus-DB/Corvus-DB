import type { NodeUtil } from "@/model/nodeUtil";
import type { DbTreeDataProvider } from "@/provider/treeDataProvider";
import type { ConnectionStore } from "@/service/common/connectionStore";
import type { ConnectionManager } from "@/service/connectionManager";
import type { QueryUnit } from "@/service/queryUnit";
import type * as guard from "@/service/guard";
import type { ServiceManager } from "@/service/serviceManager";

/**
 * What Node, the base of every tree item, needs from the services. They work
 * with its subclasses, so importing them in node.ts would load those before
 * their base class. ServiceManager fills this in.
 */
export const services = {} as {
    NodeUtil: typeof NodeUtil;
    DbTreeDataProvider: typeof DbTreeDataProvider;
    ConnectionManager: typeof ConnectionManager;
    QueryUnit: typeof QueryUnit;
    ServiceManager: typeof ServiceManager;
    guard: typeof guard;
    ConnectionStore: typeof ConnectionStore;
};
