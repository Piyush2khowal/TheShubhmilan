/**
 * upload.server.ts
 * Server-side permanent image storage handler.
 *
 * - If real Cloudinary credentials are configured in env, uploads to Cloudinary
 *   and returns a permanent `https://res.cloudinary.com/...` URL.
 * - Otherwise (or if Cloudinary placeholders are still present), stores the image
 *   permanently in MongoDB (`MediaModel`) and returns `/api/media/<id>`.
 * - Never stores local computer file paths (`C:\...`, `file://`, `blob:`).
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const PLACEHOLDER_VALUES = new Set([
  "",
  "your_cloud_name",
  "your_api_key",
  "your_api_secret",
  "changeme",
  "placeholder",
]);

function isRealEnvValue(val: string | undefined): val is string {
  if (!val) return false;
  const trimmed = val.trim();
  return Boolean(trimmed) && !PLACEHOLDER_VALUES.has(trimmed.toLowerCase());
}

export function getCloudinaryConfig(): {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
} | null {
  const cloudName = process.env["CLOUDINARY_CLOUD_NAME"];
  const apiKey = process.env["CLOUDINARY_API_KEY"];
  const apiSecret = process.env["CLOUDINARY_API_SECRET"];

  if (isRealEnvValue(cloudName) && isRealEnvValue(apiKey) && isRealEnvValue(apiSecret)) {
    return { cloudName: cloudName.trim(), apiKey: apiKey.trim(), apiSecret: apiSecret.trim() };
  }
  return null;
}

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

function parseImageDataUri(dataUri: string): { contentType: string; buffer: Buffer } {
  const match = /^data:([a-z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUri.trim());
  if (!match) {
    throw new Error("Invalid image file format. Please upload a valid JPG, PNG, or WEBP photo.");
  }

  const contentType = match[1]!.toLowerCase() === "image/jpg" ? "image/jpeg" : match[1]!.toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(contentType)) {
    throw new Error(`Unsupported image type "${contentType}". Use JPG, PNG, WEBP, or GIF.`);
  }

  const buffer = Buffer.from(match[2]!, "base64");
  if (buffer.byteLength === 0) {
    throw new Error("The selected image file is empty.");
  }
  if (buffer.byteLength > 12 * 1024 * 1024) {
    throw new Error("Image is too large (max 12 MB). Please choose a smaller image.");
  }

  return { contentType, buffer };
}

async function uploadToCloudinary(
  dataUri: string,
  folder: string,
  cfg: { cloudName: string; apiKey: string; apiSecret: string },
): Promise<string> {
  const url = `https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`;
  const timestamp = Math.round(Date.now() / 1000);
  const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;

  const { createHmac } = await import("node:crypto");
  const signature = createHmac("sha1", cfg.apiSecret).update(paramsToSign).digest("hex");

  const formData = new FormData();
  formData.append("file", dataUri);
  formData.append("folder", folder);
  formData.append("timestamp", String(timestamp));
  formData.append("api_key", cfg.apiKey);
  formData.append("signature", signature);

  const response = await fetch(url, { method: "POST", body: formData });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Cloudinary upload failed (${response.status}): ${text}`);
  }

  const result = (await response.json()) as { secure_url?: string; error?: { message?: string } };
  if (result.error?.message) {
    throw new Error(`Cloudinary error: ${result.error.message}`);
  }
  if (!result.secure_url) {
    throw new Error("Cloudinary did not return an image URL.");
  }
  return result.secure_url;
}

async function storePermanentImage(
  dataUri: string,
  folder = "shubhmilan/products",
  filename = "",
): Promise<{ url: string; storage: "cloudinary" | "mongodb" }> {
  const { contentType, buffer } = parseImageDataUri(dataUri);

  const cloudinaryCfg = getCloudinaryConfig();
  if (cloudinaryCfg) {
    const url = await uploadToCloudinary(dataUri, folder, cloudinaryCfg);
    return { url, storage: "cloudinary" };
  }

  const { saveMediaToMongo } = await import("./media-model.server");
  const id = await saveMediaToMongo({
    buffer,
    contentType,
    filename,
    folder,
  });
  return { url: `/api/media/${id}`, storage: "mongodb" };
}

/* ------------------------------------------------------------------ */
/* SERVER FUNCTIONS                                                    */
/* ------------------------------------------------------------------ */

const uploadInput = z.object({
  dataUri: z.string().min(10),
  folder: z.string().default("shubhmilan/products"),
  filename: z.string().max(200).optional().default(""),
});

/** Upload a single image from Admin. Returns permanent URL. */
export const uploadAdminImage = createServerFn({ method: "POST" })
  .validator(uploadInput)
  .handler(async ({ data }) => {
    const { requireAdmin } = await import("./admin-auth.server");
    requireAdmin();
    return storePermanentImage(data.dataUri, data.folder, data.filename);
  });

/** Upload multiple images from Admin. Returns array of permanent URLs. */
export const uploadAdminImages = createServerFn({ method: "POST" })
  .validator(
    z.object({
      images: z.array(uploadInput).min(1).max(20),
    }),
  )
  .handler(async ({ data }) => {
    const { requireAdmin } = await import("./admin-auth.server");
    requireAdmin();

    const results = await Promise.all(
      data.images.map((img) => storePermanentImage(img.dataUri, img.folder, img.filename)),
    );
    return {
      urls: results.map((r) => r.url),
      storage: results[0]?.storage ?? "mongodb",
    };
  });

/** Report active permanent image storage backend to the Admin Dashboard. */
export const getUploadStorageStatus = createServerFn({ method: "GET" }).handler(async () => {
  const { requireAdmin } = await import("./admin-auth.server");
  requireAdmin();
  return {
    provider: getCloudinaryConfig() ? ("cloudinary" as const) : ("mongodb" as const),
  };
});
