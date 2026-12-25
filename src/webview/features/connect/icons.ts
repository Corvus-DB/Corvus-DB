import type { DatabaseType } from "@/shared/servers";

const icons = import.meta.glob<string>("../../../../resources/servers/*.svg", { eager: true, query: "?url", import: "default" });

export const serverIcon = (type: DatabaseType) => icons[`../../../../resources/servers/${type}.svg`];
