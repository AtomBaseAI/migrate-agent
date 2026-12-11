import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin, currentAdmin } from "@/lib/auth";
import { hashPassword, verifyPassword } from "@/lib/password";

// GET /api/admin-users/me — the signed-in admin's own account data
export async function GET() {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const me = await currentAdmin();
  if (!me.id) {
    return NextResponse.json(
      { error: "Session too old — please sign in again" },
      { status: 401 }
    );
  }
  const user = await db.adminUser.findUnique({ where: { id: me.id } });
  if (!user) {
    return NextResponse.json({ error: "Account not found" }, { status: 404 });
  }
  const { password: _pw, ...publicUser } = user;
  return NextResponse.json(publicUser);
}

// PATCH /api/admin-users/me — any signed-in admin can change their own name,
// and reset their own password (verified against the current password).
export async function PATCH(req: NextRequest) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const me = await currentAdmin();
  if (!me.id) {
    // Stale session created before accounts were stored in the DB — the user
    // needs to sign in again with a real account.
    return NextResponse.json(
      { error: "Session too old — please sign in again" },
      { status: 401 }
    );
  }
  const user = await db.adminUser.findUnique({ where: { id: me.id } });
  if (!user) {
    return NextResponse.json({ error: "Account not found" }, { status: 404 });
  }

  const { name, currentPassword, newPassword } = await req.json();
  const data: { name?: string; password?: string } = {};

  if (name !== undefined) {
    const cleanName = typeof name === "string" ? name.trim() : "";
    if (!cleanName) {
      return NextResponse.json({ error: "Name cannot be empty" }, { status: 400 });
    }
    data.name = cleanName;
  }

  if (newPassword !== undefined) {
    if (typeof newPassword !== "string" || newPassword.length < 8) {
      return NextResponse.json(
        { error: "New password must be at least 8 characters" },
        { status: 400 }
      );
    }
    if (
      typeof currentPassword !== "string" ||
      !verifyPassword(currentPassword, user.password)
    ) {
      return NextResponse.json(
        { error: "Current password is incorrect" },
        { status: 400 }
      );
    }
    data.password = hashPassword(newPassword);
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  }

  const updated = await db.adminUser.update({ where: { id: me.id }, data });
  const { password: _pw, ...publicUser } = updated;
  return NextResponse.json(publicUser);
}
