/**
 * Downscales a captured photo to a small JPEG data URL.
 *
 * The backend's proof field is a plain string and there is no upload/object-store
 * route yet, so the compressed data URL is stored inline on the order. That works and
 * renders anywhere an <img src> is accepted, but it is not free — a real deployment
 * should POST the blob to S3/Cloudinary and store the returned URL instead. Keep the
 * output small enough that the order document stays well clear of Mongo's 16MB cap.
 */
const MAX_EDGE = 900;
const JPEG_QUALITY = 0.6;

export async function compressToDataUrl(file: File): Promise<string> {
  const bitmap = await loadImage(file);

  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not process the photo on this device.");
  ctx.drawImage(bitmap, 0, 0, width, height);

  return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That file could not be read as an image."));
    };
    img.src = url;
  });
}
