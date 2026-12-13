import { Schema, model, type InferSchemaType } from "mongoose";
import { logger } from "../logger";

const pendingUploadSchema = new Schema({
  uploadId: { type: String, required: true },
  key: { type: String, required: true },
  size: { type: Number, required: true, min: 1 },
  createdAt: { type: Date, required: true, default: Date.now },
}, { _id: false });

const roomSchema = new Schema(
  {
    roomId: { type: String, required: true, unique: true, index: true },
    hostId: { type: String, required: true },
    videoPath: { type: String, default: null },
    videoKey: { type: String, default: null },
    videoSize: { type: Number, default: null, min: 0 },
    videoMimeType: { type: String, default: null },
    pendingUpload: { type: pendingUploadSchema, default: null },
    playback: {
      isPlaying: { type: Boolean, default: false },
      currentTime: { type: Number, default: 0 },
      updatedAt: { type: Number, default: () => Date.now() },
    },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

roomSchema.index({ "pendingUpload.createdAt": 1 }, { sparse: true });
roomSchema.index({ hostId: 1, createdAt: 1 });

export type RoomDoc = InferSchemaType<typeof roomSchema>;
export const Room = model("Room", roomSchema);

export function roomHasVideo(room: { videoKey?: string | null; videoPath?: string | null }): boolean {
  return Boolean(room.videoKey || room.videoPath);
}

export async function prepareRoomCleanup(): Promise<void> {
  await Room.init();
  const indexes = await Room.collection.listIndexes().toArray();
  const byAge = indexes.filter(index => Object.keys(index.key).length === 1 && "createdAt" in index.key);
  for (const index of byAge) {
    if (index.expireAfterSeconds !== undefined && index.name) {
      await Room.collection.dropIndex(index.name);
      logger.info("Dropped Room createdAt TTL index");
    }
  }
  if (!byAge.some(index => index.expireAfterSeconds === undefined)) {
    await Room.collection.createIndex({ createdAt: 1 });
  }

  // Legacy upload age is unknown. Give each one a full day from the first migration.
  await Room.updateMany(
    { "pendingUpload.uploadId": { $exists: true }, "pendingUpload.createdAt": null },
    { $set: { "pendingUpload.createdAt": new Date() } },
  );
}
