import type { Config } from "../configSchema";
import { LocalStorageProvider } from "./LocalStorageProvider";
import { R2StorageProvider } from "./R2StorageProvider";
import type { StorageProvider } from "./StorageProvider";

export function createStorageProvider(config: Config): StorageProvider {
  return config.STORAGE_DRIVER === "r2"
    ? new R2StorageProvider(config)
    : new LocalStorageProvider(config.UPLOAD_DIR);
}
