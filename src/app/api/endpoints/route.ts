import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";

// ─── Endpoint Access: presigned-style share links ───
// GET  /api/endpoints          → list all endpoints (admin only)
// POST /api/endpoints          → create an endpoint (name + expiry); the
//                                unguessable access token is generated here.

export async function GET() {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const endpoints = await db.endpointAccess.findMany({
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(endpoints);
}

export async function POST(req: NextRequest) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await req.json();
  const { name, expiresAt } = body;

  if (!name || !name.trim()) {
    return NextResponse.json({ error: "Name is required" }, { status: 400 });
  }
  const expiry = expiresAt ? new Date(expiresAt) : null;
  if (!expiry || isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) {
    return NextResponse.json(
      { error: "A valid expiry date in the future is required" },
      { status: 400 }
    );
  }

  // 32 hex chars from CSPRNG — unguessable, URL-safe.
  const token = randomBytes(16).toString("hex");

  const endpoint = await db.endpointAccess.create({
    data: {
      name: name.trim(),
      token,
      expiresAt: expiry,
      overrides: "{}",
    },
  });
  return NextResponse.json(endpoint, { status: 201 });
}
