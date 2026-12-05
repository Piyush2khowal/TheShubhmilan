import mongoose, { Schema, type InferSchemaType } from "mongoose";

import { connectToDatabase } from "./mongodb.server";

const mediaSchema = new Schema(
  {
    data: { type: Buffer, required: true },
    contentType: { type: String, required: true, trim: true },
    filename: { type: String, trim: true, default: "" },
    folder: { type: String, trim: true, default: "shubhmilan" },
    size: { type: Number, default: 0 },
  },
  { timestamps: true },
);

type MediaDocument = InferSchemaType<typeof mediaSchema> & {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const MediaModel =
  (mongoose.models["Media"] as mongoose.Model<MediaDocument>) ||
  mongoose.model<MediaDocument>("Media", mediaSchema);

export async function saveMediaToMongo(input: {
  buffer: Buffer;
  contentType: string;
  filename?: string;
  folder?: string;
}) {
  await connectToDatabase();
  const doc = await MediaModel.create({
    data: input.buffer,
    contentType: input.contentType,
    filename: input.filename || "",
    folder: input.folder || "shubhmilan",
    size: input.buffer.byteLength,
  });
  return doc._id.toString();
}

export async function getMediaFromMongo(rawId: string) {
  // Support optional extension suffix like /api/media/65f...jpg
  const cleanId = rawId.replace(/\.[a-z0-9]+$/i, "").trim();
  if (!mongoose.Types.ObjectId.isValid(cleanId)) {
    return null;
  }
  await connectToDatabase();
  const doc = await MediaModel.findById(cleanId).lean();
  if (!doc || !doc.data) return null;

  const raw = doc.data as unknown;
  const buffer = Buffer.isBuffer(raw)
    ? raw
    : raw && typeof raw === "object" && "buffer" in (raw as Record<string, unknown>)
      ? Buffer.from((raw as { buffer: ArrayBuffer }).buffer)
      : Buffer.from(raw as Uint8Array);

  return {
    data: buffer,
    contentType: doc.contentType || "image/jpeg",
    filename: doc.filename || "image",
  };
}
