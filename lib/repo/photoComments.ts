import { getDb } from "@/lib/db";

export async function photoComments(orgId: number, stem: string) {
  const rows = await getDb().prepare(`SELECT c.id, c.body, c.created_at, u.display_name AS author
    FROM photo_comments c JOIN users u ON u.id = c.author_id
    WHERE c.organization_id = ? AND c.photo_stem = ? ORDER BY c.id DESC LIMIT 100`).all(orgId, stem);
  return rows.reverse();
}

export async function addPhotoComment(orgId: number, stem: string, authorId: number, body: string, clientKey: string) {
  await getDb().prepare(`INSERT INTO photo_comments (organization_id, photo_stem, author_id, body, client_key, created_at)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (author_id, client_key) WHERE client_key IS NOT NULL DO NOTHING`)
    .run(orgId, stem, authorId, body, clientKey, new Date().toISOString());
}
