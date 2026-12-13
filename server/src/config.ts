import dotenv from "dotenv";
import { ConfigurationError, parseConfig, type Config } from "./configSchema";
import { logger } from "./logger";

function loadConfig(): Config {
  dotenv.config({ path: new URL("../.env", import.meta.url), quiet: true });
  try {
    return parseConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigurationError)) throw error;
    logger.fatal(error.message);
    process.exit(1);
  }
}

export const config = loadConfig();
