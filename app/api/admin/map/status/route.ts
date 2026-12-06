import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { mapSettings } from "@/lib/repo/mapSettings";
import { OFFLINE_PROVIDER_ID, PROVIDERS, PROVIDER_IDS } from "@/lib/mapProviders";
import { provinceStates } from "@/lib/mapArchives";
import { IRAN_PROVINCES } from "@/lib/iranProvinces";

/** The platform owner's basemap status: chosen provider, the provider's newest available
 *  version (resolved and verified), and each province's on-disk downloaded state. The
 *  dashboard's province map and version line are driven entirely by this. */
export async function GET(req: NextRequest) {
  const guard = await requireRole(req, ["platform_owner"]);
  if (!guard.ok) return guard.response;

  const settings = await mapSettings();
  // The owner selects an ONLINE source; the offline (Protomaps) archive is always refreshed
  // by cron as the fallback, so its version is reported too.
  const provider = PROVIDERS[settings.provider];
  const latest = await provider.latest().catch(() => null);
  const offlineLatest = await PROVIDERS[OFFLINE_PROVIDER_ID].latest().catch(() => null);
  const states = await provinceStates();
  const byId = new Map(states.map((s) => [s.id, s]));

  return NextResponse.json({
    ok: true,
    provider: settings.provider,
    providers: PROVIDER_IDS.map((id) => ({
      id,
      label: PROVIDERS[id].label,
      kind: PROVIDERS[id].kind,
      clustered: PROVIDERS[id].requiresClustered,
      tileTemplate: PROVIDERS[id].tileTemplate,
      available: true,
    })),
    latestVersion: latest?.version ?? null,
    offlineVersion: offlineLatest?.version ?? null,
    provinces: IRAN_PROVINCES.map((p) => ({
      id: p.id,
      fa: p.fa,
      name: p.name,
      version: byId.get(p.id)?.version ?? null,
      size: byId.get(p.id)?.size ?? null,
    })),
  });
}