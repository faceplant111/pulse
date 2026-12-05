import { getSupabase } from "@/lib/supabase/client";

export async function compressImage(file: File) {
  const bitmap = await createImageBitmap(file);
  const max = 1280;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  bitmap.close();
  if (!blob || blob.size > 1_800_000) throw new Error("too big");
  return blob;
}

export async function uploadChatFile(conversationId: string, file: Blob, extension: string, contentType: string) {
  const path = `${conversationId}/${crypto.randomUUID()}.${extension}`;
  const { error } = await getSupabase().storage.from("chat-media").upload(path, file, {
    contentType,
    upsert: false,
  });
  if (error) throw error;
  return path;
}
