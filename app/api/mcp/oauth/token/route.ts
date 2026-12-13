import type { NextRequest } from "next/server";
import { integrationJson, integrationText } from "@/lib/integrationHttp";
import { tokenRequest } from "@/lib/mcp/oauth";
import { redeemMcpCode } from "@/lib/repo/mcpOAuth";

export async function POST(req: NextRequest) {
  if (req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/x-www-form-urlencoded") {
    return integrationJson({ error: "invalid_request" },400);
  }
  const body = await integrationText(req,8192);
  const params = body === null ? null : tokenRequest(new URLSearchParams(body));
  const token = params && await redeemMcpCode(params);
  return token ? integrationJson(token) : integrationJson({ error: "invalid_grant" },400);
}
