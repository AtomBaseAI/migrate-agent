import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import type { EndpointOverrides } from "@/lib/types";

// ─── Endpoint Access: update / delete a single share link ───
// PUT    /api/endpoints/[id] → rename, re-date, activate/deactivate,
//                             or replace the course/lab overrides map
// DELETE /api/endpoints/[id] → remove the endpoint (its URL stops working)

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const body = await req.json();
  const { name, expiresAt, active, overrides } = body;

  const data: Record<string, unknown> = {};
  if (name !== undefined) {
    if (!name || !name.trim()) {
      return NextResponse.json({ error: "Name is required" }, { status: 400 });
    }
    data.name = name.trim();
  }
  if (expiresAt !== undefined) {
    const expiry = new Date(expiresAt);
    if (isNaN(expiry.getTime())) {
      return NextResponse.json({ error: "Invalid expiry date" }, { status: 400 });
    }
    data.expiresAt = expiry;
  }
  if (active !== undefined) data.active = !!active;
  if (overrides !== undefined) {
    // Validate the overrides map: keys are ids, values are "open" | "lock".
    const clean: EndpointOverrides = {};
    for (const [key, value] of Object.entries(overrides as Record<string, unknown>)) {
      if (value === "open" || value === "lock") clean[key] = value;
    }
    data.overrides = JSON.stringify(clean);
  }

  const endpoint = await db.endpointAccess.update({ where: { id }, data });
  return NextResponse.json(endpoint);
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  await db.endpointAccess.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
