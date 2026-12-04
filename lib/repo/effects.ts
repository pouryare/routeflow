import { getDb } from "@/lib/db";
import { isCompanyFx, type CompanyFx } from "@/lib/fx";
import { DEFAULT_SKIN, isSkin, type Skin } from "@/lib/soundRecipes";
import { DEFAULT_PRELINE_COLOR, isPrelineColor, type PrelineColor } from "@/lib/prelineColors";

/** The company's look and sound, set by the owner for everyone in the company: the switch for
 *  decorative effects and the sound skin (F117). One read, since every screen asks for both. */
export async function companyLookFor(organizationId: number): Promise<{ effects: CompanyFx; soundSkin: Skin; prelineColor: PrelineColor }> {
  const row = (await getDb().prepare("SELECT effects, sound_skin, preline_color FROM organizations WHERE id = ?").get(organizationId)) as
    | { effects: string; sound_skin: string; preline_color: string | null }
    | undefined;
  return {
    effects: isCompanyFx(row?.effects) ? row.effects : "auto",
    soundSkin: isSkin(row?.sound_skin) ? row.sound_skin : DEFAULT_SKIN,
    prelineColor: isPrelineColor(row?.preline_color) ? row.preline_color : DEFAULT_PRELINE_COLOR,
  };
}

export async function setEffects(organizationId: number, effects: CompanyFx): Promise<void> {
  await getDb().prepare("UPDATE organizations SET effects = ? WHERE id = ?").run(effects, organizationId);
}

export async function setCompanyPrelineColor(organizationId: number, color: PrelineColor): Promise<void> {
  await getDb().prepare("UPDATE organizations SET preline_color = ? WHERE id = ?").run(color, organizationId);
}
