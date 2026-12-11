/* Cloudflare D1 binding accessor for Next.js on Cloudflare Pages (edge runtime). */
import { getRequestContext } from "@cloudflare/next-on-pages";

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean; meta?: Record<string, unknown> }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<T[]>;
}

export function getD1(): D1DatabaseLike | null {
  try {
    const ctx = getRequestContext();
    const env = ctx?.env as Record<string, unknown> | undefined;
    const db = env?.DB as D1DatabaseLike | undefined;
    if (db && typeof db.prepare === "function") return db;
  } catch {
    // Local next dev without wrangler pages dev
  }
  const globalDb = (globalThis as Record<string, unknown>).DB as D1DatabaseLike | undefined;
  if (globalDb && typeof globalDb.prepare === "function") return globalDb;
  return null;
}

export function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function makeAssessmentId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `asmt_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
