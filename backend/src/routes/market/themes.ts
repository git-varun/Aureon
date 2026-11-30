import {operationEpoch} from "../../prisma";
import {requestContext} from "../../lib/requestContext";
import {objectBody} from "../../lib/validation";
import {createResearchBasket} from "../../lib/market/createBasket";
import {prisma} from "../../prisma";
import {v4 as uuid} from "uuid";
import {scheduledJobsQueue} from "../../lib/jobs/queues";
import { generateThematicBaskets } from "../../lib/market/generateThemes";
import { Router } from "express";
import { getCurrentUser } from "../../lib/users";
import {ForbiddenError,RequestValidationError, NotFoundError } from "../../lib/errors";
import {
  getCustomThemesForUser,
  listThemes,
  getThemeDetail,
  getThemeSignals,
  getThemeNav,
  forkTheme,
  updateTheme,
  deleteTheme,
  getThemesForSymbol,
  resolveTheme,
} from "../../lib/market/themes";

export const themesRouter = Router();
themesRouter.post("/themes",async(req,res)=>{const user=await getCurrentUser();res.status(201).json(await createResearchBasket(req.body,user.id));});
themesRouter.post("/themes/generate", async (req, res) => { const user = await getCurrentUser(); res.json(await generateThematicBaskets(user.id, (req.body===undefined?undefined:objectBody(req.body).region))); });

// Port of MarketService.list_themes (GET /market/themes).
themesRouter.get("/themes", async (_req, res) => {
  const user = await getCurrentUser();
  const customThemes = await getCustomThemesForUser(user.id);
  res.json(await listThemes(customThemes, user.id));
});

themesRouter.post("/themes/:themeId/refresh", async (req,res)=>{
 const user=await getCurrentUser();const theme=resolveTheme(req.params.themeId,await getCustomThemesForUser(user.id));
 if(!theme)throw new NotFoundError("Theme not found");
 const active=await prisma.jobLog.findFirst({where:{jobName:"refresh_theme_assets",status:{in:["PENDING","RUNNING"]},resultSummary:{path:["theme_id"],equals:theme.id},startedAt:{gte:new Date(Date.now()-7200000)}}});
 if(active?.taskId){res.status(202).json({task_id:active.taskId,job_name:"refresh_theme_assets"});return;}
 const taskId=uuid();const log=await prisma.jobLog.create({data:{jobName:"refresh_theme_assets",taskId,status:"PENDING",resultSummary:{theme_id:theme.id,total:theme.symbols.length,processed:0}}});
 try{await scheduledJobsQueue.add("refreshThemeAssets",{epoch: await operationEpoch(), logId:log.id,requestId:requestContext.getStore()?.requestId},{jobId:taskId});}catch(e){await prisma.jobLog.update({where:{id:log.id},data:{status:"FAILED",errorMessage:String(e),endedAt:new Date()}});throw e;}
 res.status(202).json({task_id:taskId,job_name:"refresh_theme_assets"});
});
themesRouter.get("/themes/:themeId/recommendations",async(req,res)=>{
 const user=await getCurrentUser();const theme=resolveTheme(req.params.themeId,await getCustomThemesForUser(user.id));if(!theme)throw new NotFoundError("Theme not found");
 const assets=await prisma.asset.findMany({where:{symbol:{in:theme.symbols}},select:{id:true,symbol:true}});
 const symbols=new Map(assets.map(a=>[a.id,a.symbol]));
 const rows=await prisma.recommendations.findMany({where:{asset_id:{in:assets.map(a=>a.id)},status:"active"},orderBy:{created_at:"desc"},take:50});
 res.json(rows.map(r=>({id:r.id,action:r.recommendation_state,scope:{ref:symbols.get(r.asset_id)},confidence:Math.round(Number(r.confidence_score)*100),createdAt:r.created_at.toISOString(),title:`${r.recommendation_state} · stored rule-engine observation; verify evidence before acting`})));
});

// Port of MarketService.get_theme_detail.
themesRouter.get("/themes/:themeId", async (req, res) => {
  const user = await getCurrentUser();
  const customThemes = await getCustomThemesForUser(user.id);
  res.json(await getThemeDetail(req.params.themeId, customThemes));
});

// Port of MarketService.get_theme_signals.
themesRouter.get("/themes/:themeId/signals", async (req, res) => {
  const user = await getCurrentUser();
  const customThemes = await getCustomThemesForUser(user.id);
  res.json(await getThemeSignals(req.params.themeId, customThemes));
});

// Port of MarketService.get_theme_nav. NotFoundError maps to 422 when the
// message is about missing price history, 404 otherwise — matches Python's
// explicit status_code branch in market.py's get_theme_nav route (not the
// generic errorHandler's NotFoundError->404).
themesRouter.get("/themes/:themeId/nav", async (req, res, next) => {
  try {
    const user = await getCurrentUser();
    const customThemes = await getCustomThemesForUser(user.id);
    const daysParam = req.query.days;
    const days = daysParam !== undefined ? Number(daysParam) : 365;
    res.json(await getThemeNav(req.params.themeId, days, customThemes));
  } catch (e) {
    if (e instanceof NotFoundError) {
      if(e.message.toLowerCase().includes("price history"))throw new RequestValidationError(e.message);
      throw e;
    }
    next(e);
  }
});

// Port of MarketService.fork_theme (POST /market/themes/{theme_id}/fork).
themesRouter.post("/themes/:themeId/fork", async (req, res) => {
  const user = await getCurrentUser();
  const customThemes = await getCustomThemesForUser(user.id);
  const newId = await forkTheme(req.params.themeId, objectBody(req.body).name as string, user.id, customThemes);
  const refreshed = await getCustomThemesForUser(user.id);
  res.json(refreshed[newId]);
});

// Port of MarketService.update_theme (PUT /market/themes/{theme_id}).
// NotFoundError ("Not authorized or theme not found") maps to 403 here —
// matches Python's explicit HTTPException(403), not the generic
// errorHandler's NotFoundError->404.
themesRouter.put("/themes/:themeId", async (req, res, next) => {
  try {
    const user = await getCurrentUser();
    await updateTheme(req.params.themeId, objectBody(req.body).name as string, objectBody(req.body).weights as Record<string,number>, user.id, objectBody(req.body).description as string);
    const refreshed = await getCustomThemesForUser(user.id);
    res.json(refreshed[req.params.themeId]);
  } catch (e) {
    if (e instanceof NotFoundError) {
      throw new ForbiddenError(e.message);
    }
    next(e);
  }
});

// Port of MarketService.delete_theme. Same 403-via-NotFoundError mapping as
// the PUT route above.
themesRouter.delete("/themes/:themeId", async (req, res, next) => {
  try {
    const user = await getCurrentUser();
    await deleteTheme(req.params.themeId, user.id);
    res.json({ status: "deleted", theme_id: req.params.themeId });
  } catch (e) {
    if (e instanceof NotFoundError) {
      throw new ForbiddenError(e.message);
    }
    next(e);
  }
});

// Port of MarketService.get_themes_for_symbol (GET /market/themes-for/{symbol}).
themesRouter.get("/themes-for/:symbol", async (req, res) => {
  const user = await getCurrentUser();
  const customThemes = await getCustomThemesForUser(user.id);
  res.json(await getThemesForSymbol(req.params.symbol, customThemes));
});
