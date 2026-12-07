const cache = new Map<string, Blob>();
const MAX_CACHE = 16;

/** Fit the preset inside the 512px reference canvas without distortion. */
export function garmentReferenceRect(
  width: number,
  height: number,
  size = 512,
  padding = 32,
) {
  const safeWidth = width > 0 ? width : 240;
  const safeHeight = height > 0 ? height : 260;
  const scale = Math.min((size - padding * 2) / safeWidth, (size - padding * 2) / safeHeight);
  const drawWidth = safeWidth * scale;
  const drawHeight = safeHeight * scale;
  return {
    x: (size - drawWidth) / 2,
    y: (size - drawHeight) / 2,
    width: drawWidth,
    height: drawHeight,
  };
}

/**
 * Rasterize an already-coloured wardrobe preset URL into a 512×512 white
 * reference. The preset shape becomes the img2img draft, so the generated
 * garment keeps the same silhouette instead of drifting into a person or a
 * photo.
 */
export async function garmentReference(
  url: string,
  size?: { width: number; height: number },
): Promise<Blob | undefined> {
  if (typeof document === "undefined" || !url) return undefined;
  const cached = cache.get(url);
  if (cached) return cached;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    if (typeof canvas.getContext !== "function" || typeof canvas.toBlob !== "function") return undefined;
    const context = canvas.getContext("2d");
    if (!context) return undefined;

    const image = new Image();
    image.decoding = "async";
    const loaded = await Promise.race([
      new Promise<boolean>((resolve) => {
        image.onload = () => resolve(true);
        image.onerror = () => resolve(false);
        image.src = url;
      }),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2000)),
    ]);
    if (!loaded) return undefined;

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, 512, 512);
    const sourceWidth = size?.width || image.naturalWidth || 240;
    const sourceHeight = size?.height || image.naturalHeight || 260;
    const rect = garmentReferenceRect(sourceWidth, sourceHeight);
    context.drawImage(image, rect.x, rect.y, rect.width, rect.height);
    const blob = await new Promise<Blob | null>((resolve) => {
      try { canvas.toBlob((value) => resolve(value), "image/png"); }
      catch { resolve(null); }
    });
    if (!blob) return undefined;
    if (cache.size >= MAX_CACHE) cache.clear();
    cache.set(url, blob);
    return blob;
  } catch {
    // Canvas or SVG loading can be unavailable (tests, private mode). The
    // generator then falls back to text-to-image.
    return undefined;
  }
}
