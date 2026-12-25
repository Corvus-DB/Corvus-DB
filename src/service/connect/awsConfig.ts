import { fromIni, fromNodeProviderChain } from "@aws-sdk/credential-providers";
import type { Node } from "@/model/interface/node";

/** The keys of the connection, its profile, or whatever the aws cli would use. */
export function awsConfig(node: Node) {
    const text = (key: string) => node.options?.[key] ? String(node.options[key]).trim() : undefined;
    const accessKeyId = text("accessKeyId"), secretAccessKey = text("secretAccessKey"), profile = text("profile");
    return {
        region: text("region") || "us-east-1",
        endpoint: text("endpoint"),
        credentials: accessKeyId ? { accessKeyId, secretAccessKey, sessionToken: text("sessionToken") } : profile ? fromIni({ profile }) : fromNodeProviderChain(),
    };
}
