/* Server-side authentication & Admin authorization for Math Analyzer.
 *
 * - Normal teacher usage (viewing cloud assessments, uploading/grading papers,
 *   sharing answer keys) works directly without a Google login wall.
 * - Destructive actions (deleting cloud assessments or removing classes from
 *   the shared cloud database) strictly require a verified Admin session cookie
 *   (`ksz_admin_session`) signed with SESSION_SECRET.
 */
import { NextRequest, NextResponse } from "next/server";
import { SignJWT, jwtVerify } from "jose";

export const ADMIN_COOKIE = "ksz_admin_session";
const ADMIN_SESSION_DAYS = 14;
export const ADMIN_SESSION_MAX_AGE = ADMIN_SESSION_DAYS * 24 * 60 * 60;

export interface AdminClaims {
  role: "admin";
  username: string;
}

function getSessionSecret(): Uint8Array | null {
  const raw = process.env.SESSION_SECRET;
  if (!raw) return null;
  return new TextEncoder().encode(raw);
}

function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

export function adminConfigured(): boolean {
  return Boolean(process.env.SESSION_SECRET && process.env.ADMIN_PASSWORD);
}

export function verifyAdminCredentials(username: string, password: string): { ok: true; username: string } | { ok: false; error: string } {
  const configuredPassword = process.env.ADMIN_PASSWORD;
  if (!configuredPassword || !process.env.SESSION_SECRET) {
    return { ok: false, error: "伺服器尚未設定管理員密碼（ADMIN_PASSWORD）。" };
  }
  const configuredUser = (process.env.ADMIN_USERNAME || "admin").trim();
  const inputUser = username.trim();
  if (!inputUser || !password) {
    return { ok: false, error: "請輸入管理員帳號及密碼。" };
  }
  const userOk = safeEqual(inputUser.toLowerCase(), configuredUser.toLowerCase());
  const passOk = safeEqual(password, configuredPassword);
  if (!userOk || !passOk) {
    return { ok: false, error: "管理員帳號或密碼不正確。" };
  }
  return { ok: true, username: configuredUser };
}

export async function createAdminSessionToken(username: string): Promise<string> {
  const secret = getSessionSecret();
  if (!secret) throw new Error("SESSION_SECRET 未設定");
  return new SignJWT({ role: "admin", username })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${ADMIN_SESSION_DAYS}d`)
    .sign(secret);
}

export async function getAdminSession(req: NextRequest): Promise<AdminClaims | null> {
  const secret = getSessionSecret();
  if (!secret) return null;
  const token = req.cookies.get(ADMIN_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret);
    if (payload.role !== "admin" || typeof payload.username !== "string") return null;
    return { role: "admin", username: payload.username };
  } catch {
    return null;
  }
}

export function adminCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

/** Guard for destructive admin-only routes (DELETE cloud assessments / classes). */
export async function requireAdmin(req: NextRequest): Promise<NextResponse | null> {
  if (!adminConfigured()) {
    return NextResponse.json({ error: "管理員功能尚未啟用（未設定 ADMIN_PASSWORD）。" }, { status: 503 });
  }
  const admin = await getAdminSession(req);
  if (!admin) {
    return NextResponse.json({ error: "此操作只限管理員執行，請先登入管理員帳號。", admin_required: true }, { status: 403 });
  }
  return null;
}

/** Open teacher access for viewing, scanning, grading, and cloud syncing. */
export async function requireAuth(_req: NextRequest): Promise<NextResponse | null> {
  return null;
}

/** Resolve actor label for audit timestamps (Admin or Teacher). */
export async function getActorLabel(req: NextRequest): Promise<string> {
  const admin = await getAdminSession(req);
  if (admin) return `管理員 (${admin.username})`;
  return "老師";
}
