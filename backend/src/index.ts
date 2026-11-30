import "dotenv/config";
import express from "express";
import {requestLogging,rememberRouteMount,localApiSecurity,requestOperation} from "./lib/httpMiddleware";
import Redis from "ioredis";
import { logger } from "./lib/logger";
import { portfolioRouter } from "./routes/portfolio";
import { marketAssetsRouter, marketSectorsRouter, marketRouter, themesRouter } from "./routes/market";
import { watchlistRouter } from "./routes/watchlist/watchlist";
import { usersRouter } from "./routes/users/users";
import { providersRouter } from "./routes/settings/providers";
import { jobsRouter } from "./routes/settings/jobs";
import { resetRouter } from "./routes/settings/reset";
import { aiRouter } from "./routes/ai/ai";
import { intelligenceRouter } from "./routes/ai/intelligence";
import { recommendationRouter, recommendationSeedRouter } from "./routes/ai/recommendations";
import { newsRouter } from "./routes/news/news";
import { evaluationRouter } from "./routes/evaluation/evaluation";
import { systemHealthRouter } from "./routes/monitoring/health";
import { monitoringRouter } from "./routes/monitoring/monitoring";
import { notificationsRouter } from "./routes/notifications/notifications";
import { seedDefaultProviders } from "./lib/settings/providers";
import { seedDefaultJobs } from "./lib/settings/jobDefaults";
import {apiNotFound, errorHandler } from "./lib/errorHandler";
import { prisma } from "./prisma";

const app = express();
const port = process.env.PORT ?? 8010;

app.disable('x-powered-by');
app.use(requestLogging);
app.use(localApiSecurity);
app.use("/api/v1", requestOperation);
app.use(express.json({limit:'1mb'}));
app.use("/api/v1/portfolio", rememberRouteMount, portfolioRouter);
app.use("/api/v1", rememberRouteMount, marketAssetsRouter);
app.use("/api/v1/market", rememberRouteMount, marketSectorsRouter);
app.use("/api/v1/market", rememberRouteMount, marketRouter);
app.use("/api/v1/market", rememberRouteMount, themesRouter);
app.use("/api/v1/watchlist", rememberRouteMount, watchlistRouter);
app.use("/api/v1/users", rememberRouteMount, usersRouter);
app.use("/api/v1/config", rememberRouteMount, providersRouter);
app.use("/api/v1/config", rememberRouteMount, jobsRouter);
app.use("/api/v1", rememberRouteMount, resetRouter);
app.use("/api/v1", rememberRouteMount, aiRouter);
app.use("/api/v1/intelligence", rememberRouteMount, intelligenceRouter);
app.use("/api/v1/recommendation", rememberRouteMount, recommendationRouter);
app.use("/api/v1", rememberRouteMount, recommendationSeedRouter);
app.use("/api/v1/news", rememberRouteMount, newsRouter);
app.use("/api/v1/evaluation", rememberRouteMount, evaluationRouter);
app.use("/api/v1", rememberRouteMount, systemHealthRouter);
app.use("/api/v1/monitoring", rememberRouteMount, monitoringRouter);
app.use("/api/v1/notifications", rememberRouteMount, notificationsRouter);
app.use("/api/v1",apiNotFound);
app.use(errorHandler);

process.on("uncaughtException", (err) => {
  logger.error({ err }, "uncaughtException — process exiting");
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  logger.error({ err: reason }, "unhandledRejection — process exiting");
  process.exit(1);
});

async function start() {
  await prisma.$queryRaw`SELECT 1`;
  logger.info("database connection established");

  const startupRedis = new Redis(process.env.REDIS_URL!);
  await startupRedis.ping();
  await startupRedis.quit();
  logger.info("Redis connection established");

  await seedDefaultProviders();
  await seedDefaultJobs();

  const server = app.listen(Number(port),process.env.HOST || "127.0.0.1", () => {
    logger.info({ port }, "backend listening");
  });

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => {
      logger.info({ signal }, "signal received — shutting down");
      server.close(() => {
        logger.info("server closed");
        process.exit(0);
      });
    });
  }
}

start().catch((err) => {
  logger.error({ err }, "startup failed");
  process.exit(1);
});
