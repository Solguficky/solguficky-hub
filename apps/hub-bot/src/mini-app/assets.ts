import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { imageAssetPattern } from "./client/schema.js";

// Раздача локальных картинок снимка (К-3, PER-951 §7.1): только пути
// /app/rewind/assets/<сегменты>.<ext> из белого списка расширений; путь
// проверяется тем же regex, что и `image_asset` в валидаторе снимка, поэтому
// `..`, скрытые сегменты, верхний регистр и внешние URL отсекаются до
// обращения к файловой системе.
export const assetPathPrefix = "/app/rewind/assets/";

const assetTypes: Readonly<Record<string, string>> = {
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

const maxAssetBytes = 16 * 1024 * 1024;

export type ResolvedAsset = {
  relativePath: string;
  segments: string[];
  contentType: string;
};

export function resolveAssetRequest(rawPath: string): ResolvedAsset | null {
  if (!rawPath.startsWith(assetPathPrefix)) {
    return null;
  }
  if (!imageAssetPattern.test(rawPath)) {
    return null;
  }
  const relativePath = rawPath.slice(assetPathPrefix.length);
  const segments = relativePath.split("/");
  if (
    segments.length === 0 ||
    segments.some(
      (segment) =>
        segment === "" ||
        segment === "." ||
        segment === ".." ||
        segment.startsWith(".") ||
        segment.includes("\\") ||
        segment.includes("%"),
    )
  ) {
    return null;
  }
  const extension = path.posix.extname(relativePath).toLowerCase();
  const contentType = assetTypes[extension];
  if (contentType === undefined) {
    return null;
  }
  return { relativePath, segments, contentType };
}

export async function readAssetFile(
  assetsDir: string,
  asset: ResolvedAsset,
): Promise<{ body: Buffer; contentType: string } | null> {
  const root = path.resolve(assetsDir);
  const file = path.resolve(root, ...asset.segments);
  if (!file.startsWith(root + path.sep)) {
    return null;
  }
  try {
    const info = await lstat(file);
    if (info.isSymbolicLink() || !info.isFile() || info.size > maxAssetBytes) {
      return null;
    }
    const realRoot = await realpath(root);
    const realFile = await realpath(file);
    if (!realFile.startsWith(realRoot + path.sep)) {
      return null;
    }
    const body = await readFile(realFile);
    return { body, contentType: asset.contentType };
  } catch {
    return null;
  }
}
