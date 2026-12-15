import { z } from "zod";

export const contentKinds = { image: "이미지", music: "음악", video: "영상" } as const;
const mediaUrl = z.string().trim().max(2048).url().refine((value) => {
  const url = URL.parse(value);
  return url?.protocol === "https:" && !url.username && !url.password && !url.hash;
}).transform((value) => new URL(value).href).pipe(z.string().max(2048));

const fields = {
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000),
  kind: z.enum(["image", "music", "video"]),
  media_url: mediaUrl,
};
export const contentInput = z.strictObject({ ...fields, id: z.uuid() });
export const contentIdentity = z.strictObject({ id: z.uuid(), revision: z.uuid() });
export const contentUpdate = z.discriminatedUnion("action", [
  z.strictObject({ ...fields, ...contentIdentity.shape, action: z.literal("edit") }),
  z.strictObject({ ...contentIdentity.shape, action: z.literal("publish"), authorized: z.literal(true) }),
  z.strictObject({ ...contentIdentity.shape, action: z.literal("hide") }),
]);
export const contentRecord = z.strictObject({
  ...fields, ...contentIdentity.shape, published: z.boolean(),
});
export type GeneratedContent = z.infer<typeof contentRecord>;
