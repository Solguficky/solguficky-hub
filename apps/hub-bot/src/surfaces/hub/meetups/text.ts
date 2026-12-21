import { z } from "zod";

const span = z.object({
  offset: z.number().int().nonnegative(),
  length: z.number().int().positive(),
});
const entitySchema = z.discriminatedUnion("type", [
  span.extend({
    type: z.enum([
      "bold",
      "italic",
      "underline",
      "strikethrough",
      "spoiler",
      "code",
      "blockquote",
      "expandable_blockquote",
    ]),
  }),
  span.extend({ type: z.literal("pre"), language: z.string().optional() }),
  span.extend({ type: z.literal("text_link"), url: z.string().min(1) }),
  span.extend({
    type: z.literal("custom_emoji"),
    custom_emoji_id: z.string().min(1),
  }),
]);
export type TextEntity = z.infer<typeof entitySchema>;
export const formattedTextSchema = z.object({
  text: z.string(),
  entities: z.array(entitySchema),
});
export type FormattedText = z.infer<typeof formattedTextSchema>;

// Автоматические распознавания Telegram и text_mention остаются простым текстом.
export function formatting(entities: readonly unknown[] = []): TextEntity[] {
  return entities.flatMap((entity) => {
    const parsed = entitySchema.safeParse(entity);
    return parsed.success ? [parsed.data] : [];
  });
}
