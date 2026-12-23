import { formatImageUrl } from "./formatImageUrl.js";

function parseImages(images: unknown): string[] {
  if (Array.isArray(images)) return images;
  if (typeof images === "string") {
    try {
      const parsed = JSON.parse(images);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function resolveItemImage(
  variantImages: unknown,
  productImages: unknown,
): string | null {
  const path = parseImages(variantImages)[0] || parseImages(productImages)[0];
  return path ? formatImageUrl(path) : null;
}