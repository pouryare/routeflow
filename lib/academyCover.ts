export const LESSON_COVER = /^\[\[cover:(\d+)\]\]$/;

export function withLessonCover(body: string, id: number | null): string {
  const content = body.split(/\r?\n/).filter((line) => !LESSON_COVER.test(line.trim())).join("\n");
  return id === null ? content : `[[cover:${id}]]\n\n${content.trimStart()}`;
}
