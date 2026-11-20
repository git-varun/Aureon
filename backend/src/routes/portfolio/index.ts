import {rememberRouteMount} from "../../lib/httpMiddleware";
import { Router } from "express";
import { portfoliosRouter } from "./portfolios";
import { positionsRouter } from "./positions";
import { transactionsRouter } from "./transactions";
import { importsRouter } from "./imports";
import { backupRouter } from "./backup";
import { syncRouter } from "./sync";

export const portfolioRouter = Router();

portfolioRouter.use("/portfolios", rememberRouteMount, portfoliosRouter);
portfolioRouter.use("/portfolios", rememberRouteMount, positionsRouter);
portfolioRouter.use("/portfolios", rememberRouteMount, transactionsRouter);
portfolioRouter.use("/portfolios", rememberRouteMount, importsRouter);
portfolioRouter.use("/", rememberRouteMount, backupRouter);
portfolioRouter.use("/", rememberRouteMount, syncRouter);
