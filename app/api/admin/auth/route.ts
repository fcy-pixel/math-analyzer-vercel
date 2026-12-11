/* Admin account login / session check / logout endpoint. */
import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_COOKIE,
  ADMIN_SESSION_MAX_AGE,
  adminConfigured,
  adminCookieOptions,
  createAdminSessionToken,
  getAdminSession,
  verifyAdminCredentials,
} from "@/lib/auth";

export const runtime = "edge";

/** GET — check whether current browser has a valid Admin session. */
export async function GET(req: NextRequest) {
  const admin = await getAdminSession(req);
  return NextResponse.json({
    configured: adminConfigured(),
    isAdmin: Boolean(admin),
    username: admin?.username || null,
  });
}

/** POST { username, password } — authenticate Admin and set HttpOnly cookie. */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const username = typeof body.username === "string" ? body.username : "";
    const password = typeof body.password === "string" ? body.password : "";

    const check = verifyAdminCredentials(username, password);
    if (!check.ok) {
      return NextResponse.json({ error: check.error }, { status: 401 });
    }

    const token = await createAdminSessionToken(check.username);
    const res = NextResponse.json({ ok: true, isAdmin: true, username: check.username });
    res.cookies.set(ADMIN_COOKIE, token, adminCookieOptions(ADMIN_SESSION_MAX_AGE));
    return res;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `管理員登入失敗：${msg}` }, { status: 500 });
  }
}

/** DELETE — clear Admin session cookie. */
export async function DELETE() {
  const res = NextResponse.json({ ok: true, isAdmin: false });
  res.cookies.set(ADMIN_COOKIE, "", adminCookieOptions(0));
  return res;
}
