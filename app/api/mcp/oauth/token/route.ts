import type { NextRequest } from "next/server";
import { integrationJson, integrationText } from "@/lib/integrationHttp";
import { refreshRequest, tokenRequest } from "@/lib/mcp/oauth";
import { redeemMcpCode, rotateMcpToken } from "@/lib/repo/mcpOAuth";

export async function POST(req: NextRequest) {
  if (req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/x-www-form-urlencoded") {
    return integrationJson({ error: "invalid_request" },400);
  }
  const body = await integrationText(req,8192);
  const form = new URLSearchParams(body ?? "");
  const token = form.get("grant_type") === "refresh_token"
    ? await refresh(form)
    : await exchange(form);
  return token ? integrationJson(token) : integrationJson({ error: "invalid_grant" },400);
}


async function exchange(form: URLSearchParams) {
  const params = tokenRequest(form);
  return params ? redeemMcpCode(params) : null;
}

async function refresh(form: URLSearchParams) {
  const params = refreshRequest(form);
  return params ? rotateMcpToken(params) : null;
}
