import { requestHostname } from "@/lib/companyHost";

export function mcpGatewayHost() {
  // Only a separate, explicitly configured host uses the company sign-in handoff.
  if (process.env.ROUTEFLOW_MCP_COMPANY_SIGN_IN !== "1") return null;
  try {
    const url = new URL(process.env.ROUTEFLOW_MCP_ORIGIN ?? "");
    return url.protocol === "https:" && url.href === url.origin + "/" && !url.port && url.hostname !== process.env.MAIN_HOST?.trim().toLowerCase() ? url.hostname : null;
  } catch {
    return null;
  }
}

export function isMcpGateway(headers: { get(name: string): string | null }) {
  const host = mcpGatewayHost();
  return host !== null && requestHostname(headers) === host;
}
