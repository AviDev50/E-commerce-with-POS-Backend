export function formatImageUrl(imagePath: string): string {
  if (/^https?:\/\//i.test(imagePath)) return imagePath;
  const baseUrl = (process.env.BASE_URL || "http://localhost:5000").replace(
    /\/+$/,
    "",
  );
  const normalized = imagePath.startsWith("/")
    ? imagePath
    : `/uploads/${imagePath}`;
  return `${baseUrl}${normalized}`;
}

export function formatImageUrls(imagePaths: string[]): string[] {
  return imagePaths.map(formatImageUrl);
}