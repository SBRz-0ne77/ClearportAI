import { z } from "zod";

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
  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().optional(),
  AI_SERVICE_URL: z.string().url().optional(),
  AI_SERVICE_TOKEN: z.string().optional(),
  LOCAL_LLM_URL: z.string().url().optional(),
  LOCAL_LLM_MODEL: z.string().default("qwen3.5:4b"),
  LOCAL_LLM_API_KEY: z.string().optional(),
  S3_BUCKET: z.string().default("clearport-trade-documents"),
  S3_REGION: z.string().default("ap-southeast-1"),
  S3_ENDPOINT: z.string().url().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_CALLBACK_URL: z.string().url().optional(),
  WEB_APP_URL: z.string().url().default("http://127.0.0.1:3000"),
});

export type AppEnv = z.infer<typeof envSchema>;

export const env: AppEnv = envSchema.parse(process.env);

export const allowedCorsOrigins = env.CORS_ORIGIN.split(",")
  .map((s) => s.trim())
  .filter(Boolean);
