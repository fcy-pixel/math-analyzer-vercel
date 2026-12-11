/* Legacy /api/auth endpoint retained as a no-op status route after switching to open viewing + Admin login. */
import { NextResponse } from "next/server";

export const runtime = "edge";

export async function POST() {
  return NextResponse.json({ ok: true, enforced: false });
}

export async function DELETE() {
  return NextResponse.json({ ok: true });
}
