import * as z from "zod";

export const ANALYSIS_VERSION = "asset-analysis-v2-concise";
export const analysisSchema = z.object({
  take: z.string().trim().min(1).max(12000),
  recommended_action: z.enum(["BUY", "HOLD", "REDUCE", "AVOID"]).nullable().default(null),
  confidence: z.number().min(0).max(1).nullable().default(null),
  evidence_refs: z.array(z.string()).max(50).default([]),
  missing_data: z.array(z.string()).max(100).default([]),
});
export type AssetAnalysis = z.infer<typeof analysisSchema>;
export const analysisModelSchema = analysisSchema.extend({ missing_data: z.array(z.string()).max(50).default([]) });
export const analysisJsonSchema = z.toJSONSchema(analysisModelSchema, {target: "draft-7"});
export const savedAnalysisSchema = analysisSchema.extend({ generation_id: z.uuid(), generated_at: z.iso.datetime(), model: z.string(), price_snapshot:z.object({value:z.number().nullable(),currency:z.string(),as_of:z.string().nullable(),source:z.string().nullable()}).nullable().optional() });
export const analysisRequestSchema = z.object({
  portfolio_id: z.uuid().nullable().optional(),
}).strict();

export const directiveSchema = z.object({ symbol: z.string().min(1), action: z.enum(["BUY", "HOLD", "REDUCE", "AVOID"]) }).passthrough();
export const globalBriefingSchema = z.object({ market_vibe: z.string().min(1), directives: z.array(directiveSchema), confidence_score: z.number().min(0).max(1) }).passthrough();
export const periodicBriefingSchema = z.object({ vibe: z.string().min(1), directives: z.array(directiveSchema) }).passthrough();
export const explanationSchema = z.object({ reasoning: z.string().min(1), rules_matched: z.record(z.string(), z.unknown()), confidence_factors: z.record(z.string(), z.number().min(0).max(1)) });

const briefingDirectiveModel = z.object({symbol: z.string(), action: z.enum(["BUY","HOLD","REDUCE","AVOID"]), the_why: z.string().max(350)});
export const globalBriefingModelSchema = z.object({market_vibe: z.string().min(1).max(1000), directives: z.array(briefingDirectiveModel).max(5), confidence_score: z.number().min(0).max(1), missing_data: z.array(z.string()).max(30)});
export const periodicBriefingModelSchema = z.object({vibe: z.string().min(1).max(1000), directives: z.array(briefingDirectiveModel).max(5), missing_data: z.array(z.string()).max(30)});
