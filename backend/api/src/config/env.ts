import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

// Load local .env automatically when present (gitignored; never overrides explicit shell/Render env vars)
const localEnvPath = path.resolve(process.cwd(), ".env");
if (process.env.NODE_ENV !== "test" && fs.existsSync(localEnvPath)) {
  try {
    process.loadEnvFile?.(localEnvPath);
  } catch {
    // Ignore malformed optional .env file
  }
}

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z
    .string()
    .default("http://localhost:3000,http://127.0.0.1:3000"),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(168),
  DATABASE_URL: z.preprocess(emptyToUndefined, z.string().optional()),
  REDIS_URL: z.preprocess(emptyToUndefined, z.string().optional()),
  AI_SERVICE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  AI_SERVICE_TOKEN: z.preprocess(emptyToUndefined, z.string().optional()),
  GROQ_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  GROQ_MODEL: z.string().default("llama-3.3-70b-versatile"),
  GEMINI_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  GEMINI_MODEL: z.string().default("gemini-2.5-flash"),
  LOCAL_LLM_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  LOCAL_LLM_MODEL: z.string().default("qwen3.5:4b"),
  LOCAL_LLM_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  S3_BUCKET: z.string().default("clearport-trade-documents"),
  S3_REGION: z.string().default("ap-southeast-1"),
  S3_ENDPOINT: z.preprocess(emptyToUndefined, z.string().url().optional()),
  GOOGLE_CLIENT_ID: z.preprocess(emptyToUndefined, z.string().optional()),
  GOOGLE_CLIENT_SECRET: z.preprocess(emptyToUndefined, z.string().optional()),
  GOOGLE_CALLBACK_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  WEB_APP_URL: z.string().url().default("http://127.0.0.1:3000"),
});

export type AppEnv = z.infer<typeof envSchema>;

export const env: AppEnv = envSchema.parse(process.env);

export const allowedCorsOrigins = env.CORS_ORIGIN.split(",")
  .map((s) => s.trim())
  .filter(Boolean);
