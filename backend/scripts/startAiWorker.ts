import "dotenv/config";
import { startAnalysisWorker, analysisQueue } from "../src/lib/ai/analysisJobs";
import { bullmqConnection } from "../src/lib/jobs/queues";
import { prisma } from "../src/prisma";
import { logger } from "../src/lib/logger";

import { startClaudeCompletionWorker, closeClaudeCompletionQueue } from "../src/lib/ai/providers/claudeQueue";
const completions = startClaudeCompletionWorker();
completions.on("error", err => logger.error({err}, "Claude completion worker error"));
const worker = startAnalysisWorker();
worker.on("error", err => logger.error({ err }, "AI worker error"));
worker.on("failed", (job, err) => logger.warn({ job: job?.id, message: err.message }, "AI analysis failed"));
void worker.waitUntilReady().then(() => logger.info("AI worker ready — q_ai_analysis"));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, async () => {
  await worker.close();
  await completions.close();
  await analysisQueue.close();
  await closeClaudeCompletionQueue();
  await prisma.$disconnect();
  await bullmqConnection.quit();
  process.exit(0);
});
