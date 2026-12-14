import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { store } from "./repositories/store.js";

async function bootstrap() {
  await store.ensureSeeded();
  const app = createApp();

  const server = app.listen(env.PORT, "127.0.0.1", () => {
    logger.info(
      { port: env.PORT, docs: `http://127.0.0.1:${env.PORT}/api/docs` },
      "ClearPort Express.js 5 API Gateway listening",
    );
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, "Shutting down ClearPort API Gateway");
    server.close(() => process.exit(0));
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

void bootstrap();
