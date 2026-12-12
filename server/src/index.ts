import dotenv from "dotenv";
import mongoose from "mongoose";
import { z } from "zod";
import { createApp } from "./app";
import { createServer } from "node:http";
import { createRoomSocket } from "./sockets/roomSocket";
import { uploadConfig } from "./middleware/upload";

dotenv.config({ path: [".env", ".env.example"], quiet: true });

const config = uploadConfig.extend({
  PORT: z.coerce.number().int().min(1).max(65535),
  MONGO_URI: z.string().min(1),
  CLIENT_ORIGIN: z.url({ protocol: /^https?$/ }),
}).parse(process.env);

const origin = new URL(config.CLIENT_ORIGIN).origin;
const io = createRoomSocket(origin);
const server = createServer(createApp(origin, config, io));
io.attach(server);

try {
  await mongoose.connect(config.MONGO_URI);
  console.log("MongoDB connected");
  server.listen(config.PORT, () => {
    console.log(`Server listening on port ${config.PORT}`);
  });
} catch {
  console.error("Server startup failed. Check MONGO_URI and MongoDB availability.");
  process.exitCode = 1;
}
