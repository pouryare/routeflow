import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({ role: "owner", organizationId: 1, update: vi.fn(async () => true) }));
vi.mock("@/lib/session", () => ({ requireRole: async () => ({ ok: true, session: { role: state.role, organizationId: state.organizationId, user: { organization_id: 1 } } }) }));
vi.mock("@/lib/uploads/receive", () => ({ receiveUpload: async (req: NextRequest, _session: unknown, _limit: number, fn: (req: NextRequest) => unknown) => fn(req) }));
vi.mock("@/lib/repo/companies", () => ({ MAX_LOGO_BYTES: 150_000, updateCompany: state.update }));
vi.mock("@/lib/database/scope", () => ({ withDbScope: (_scope: string, fn: () => unknown) => fn() }));
import { PATCH } from "@/app/api/admin/companies/[id]/route";

const request = (id: number, body: unknown) => PATCH(new NextRequest("http://localhost/api/admin/companies/" + id, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: String(id) }) });

describe("company color authorization", () => {
  it("lets an owner change their own company color and rejects another company", async () => {
    state.role = "owner"; state.update.mockClear();
    expect((await request(2, { preline_color: "retro" })).status).toBe(403);
    expect(state.update).not.toHaveBeenCalled();
    expect((await request(1, { preline_color: "retro" })).status).toBe(200);
    expect(state.update).toHaveBeenCalledWith(1, { preline_color: "retro" });
    expect((await request(1, { active: false })).status).toBe(403);
    expect((await request(1, { preline_color: "invalid" })).status).toBe(400);
  });
  it("lets the platform owner change the selected company", async () => {
    state.role = "platform_owner"; state.update.mockClear();
    expect((await request(2, { preline_color: "ocean" })).status).toBe(200);
    expect(state.update).toHaveBeenCalledWith(2, { preline_color: "ocean" });
  });
});
