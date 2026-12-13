import mongoose from "mongoose";
import { z } from "zod";

const required = z.string({ error: "Required" }).trim().min(1, { error: "Required", abort: true });
const positiveInteger = required.regex(/^\d+$/, "Expected a positive integer")
  .pipe(z.coerce.number<string>().int().positive());

function isMongoUri(value: string): boolean {
  if (!/^mongodb(?:\+srv)?:\/\//i.test(value)) return false;
  try {
    // The driver parses credentials, seed lists and SRV options without connecting.
    new mongoose.mongo.MongoClient(value);
    return true;
  } catch {
    return false;
  }
}

const origin = required.refine((value) => {
  if (!/^https?:\/\/[^\s/?#@*\\]+\/?$/i.test(value) || !URL.canParse(value)) return false;
  return !new URL(value).hostname.includes("*");
}, "Expected an HTTP(S) origin without credentials, paths or wildcards")
  .transform(value => new URL(value).origin);

export const defaultRoomLimits = {
  ROOM_TTL_DAYS: 7,
  MAX_ACTIVE_ROOMS: 1000,
  MAX_ROOMS_PER_CLIENT: 5,
};

const common = z.object({
  PORT: positiveInteger.pipe(z.number().max(65535)),
  NODE_ENV: z.enum(["development", "test", "production"]),
  MONGO_URI: required.refine(isMongoUri, "Expected a valid MongoDB connection string"),
  CLIENT_ORIGIN: required.transform(value => value.split(","))
    .pipe(z.array(origin)).transform(values => [...new Set(values)]).readonly(),
  UPLOAD_DIR: required,
  MAX_UPLOAD_MB: required.regex(/^\d+(?:\.\d+)?$/, "Expected a positive number")
    .pipe(z.coerce.number<string>().min(1 / 1024 ** 2).max(Number.MAX_SAFE_INTEGER / 1024 ** 2)),
  SIGNED_URL_TTL_SECONDS: positiveInteger,
  ROOM_TTL_DAYS: positiveInteger.default(defaultRoomLimits.ROOM_TTL_DAYS),
  MAX_ACTIVE_ROOMS: positiveInteger.default(defaultRoomLimits.MAX_ACTIVE_ROOMS),
  MAX_ROOMS_PER_CLIENT: positiveInteger.default(defaultRoomLimits.MAX_ROOMS_PER_CLIENT),
});

const storage = z.discriminatedUnion("STORAGE_DRIVER", [
  z.object({ STORAGE_DRIVER: z.literal("local") }),
  z.object({
    STORAGE_DRIVER: z.literal("r2"),
    R2_ACCOUNT_ID: required,
    R2_ACCESS_KEY_ID: required,
    R2_SECRET_ACCESS_KEY: required,
    R2_BUCKET: required,
  }),
], { error: "Expected local or r2" });

// Validate both groups even when unrelated settings are missing.
const schema = common.and(storage);
export type Config = Readonly<z.infer<typeof schema>>;

export class ConfigurationError extends Error {}

export function parseConfig(env: NodeJS.ProcessEnv): Config {
  const result = schema.safeParse(env);
  if (result.success) return Object.freeze(result.data);

  // Never include the raw Zod error, driver errors or environment values.
  const problems = result.error.issues.map(issue => {
    const [key, index] = issue.path;
    const entry = typeof index === "number" ? ` (entry ${index + 1})` : "";
    return `- ${String(key)}${entry}: ${issue.message}`;
  });
  throw new ConfigurationError(["Invalid server configuration", ...problems].join("\n"));
}
