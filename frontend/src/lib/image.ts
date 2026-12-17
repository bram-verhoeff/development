// Verkleint een foto in de browser. Foto's van een telefoon zijn vaak groter dan de server per verzoek aanneemt.
const MAX_SIDE = 2048;

/** Geeft een JPEG terug, of gooit een fout als de browser het bestand niet als afbeelding kan lezen. */
export async function shrinkPhoto(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("image_invalid_type");
  return new File([blob], "foto.jpg", { type: "image/jpeg" });
}
