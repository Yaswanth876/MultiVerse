import { Schema, model, type InferSchemaType } from "mongoose";

const roomSchema = new Schema(
  {
    roomId: { type: String, required: true, unique: true, index: true },
    hostId: { type: String, required: true },
    videoPath: { type: String, default: null },
    videoMimeType: { type: String, default: null },
    playback: {
      isPlaying: { type: Boolean, default: false },
      currentTime: { type: Number, default: 0 },
      updatedAt: { type: Number, default: () => Date.now() },
    },
    createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 7 }, // TTL: 7 days
  },
  { versionKey: false }
);

export type RoomDoc = InferSchemaType<typeof roomSchema>;
export const Room = model("Room", roomSchema);
