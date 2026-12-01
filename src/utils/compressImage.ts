import sharp from "sharp";
import fs from "fs/promises";
import path from "path";
import { uploadDir } from "../middlewares/upload.middleware.js";

export async function compressToWebp(file: Express.Multer.File): Promise<string> {
  const name = `colour-${Date.now()}-${Math.round(Math.random() * 1e9)}.webp`;
  try {
    await sharp(file.path)
      .rotate() // EXIF orientation fix
      .resize({ width: 1200, withoutEnlargement: true })
      .webp({ quality: 80 })
      .toFile(path.join(uploadDir, name));
  } finally {
    await fs.unlink(file.path).catch(() => {}); // original heavy file delete
  }
  return `/uploads/${name}`;
}

export async function removeUploadedFiles(urlPaths: string[]) {
  await Promise.all(
    urlPaths.map((p) =>
      fs.unlink(path.join(uploadDir, path.basename(p))).catch(() => {}),
    ),
  );
}