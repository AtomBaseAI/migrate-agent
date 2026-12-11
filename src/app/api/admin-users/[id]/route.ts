import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSuperAdmin, currentAdmin } from "@/lib/auth";
import { hashPassword } from "@/lib/password";

type Params = { params: Promise<{ id: string }> };

// PATCH /api/admin-users/[id] — edit name / role, or reset a password.
// Superadmin only. Self-edits are restricted: own role can't be changed here
// and own password must be changed through /api/admin-users/me (which
// verifies the current password), so a superadmin can't get locked out.
export async function PATCH(
  req: NextRequest,
  { params }: Params
) {
  if (!(await requireSuperAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const me = await currentAdmin();
  const target = await db.adminUser.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json({ error: "Account not found" }, { status: 404 });
  }

  const { name, role, password } = await req.json();
  const data: { name?: string; role?: string; password?: string } = {};

  if (name !== undefined) {
    const cleanName = typeof name === "string" ? name.trim() : "";
    if (!cleanName) {
      return NextResponse.json({ error: "Name cannot be empty" }, { status: 400 });
    }
    data.name = cleanName;
  }

  if (role !== undefined) {
    if (target.id === me.id) {
      return NextResponse.json(
        { error: "You cannot change your own role" },
        { status: 400 }
      );
    }
    if (role !== "admin" && role !== "superadmin") {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 });
    }
    data.role = role;
  }

  if (password !== undefined) {
    if (target.id === me.id) {
      return NextResponse.json(
        { error: "Use My Account to change your own password" },
        { status: 400 }
      );
    }
    if (typeof password !== "string" || password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters" },
        { status: 400 }
      );
    }
    data.password = hashPassword(password);
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  }

  const user = await db.adminUser.update({ where: { id }, data });
  const { password: _pw, ...publicUser } = user;
  return NextResponse.json(publicUser);
}

// DELETE /api/admin-users/[id] — remove an admin account (superadmin only).
// Guardrails: you can't delete yourself and superadmin accounts can't be
// deleted, so the panel always keeps at least one working superadmin.
export async function DELETE(
  _req: NextRequest,
  { params }: Params
) {
  if (!(await requireSuperAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const me = await currentAdmin();
  const target = await db.adminUser.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json({ error: "Account not found" }, { status: 404 });
  }
  if (target.id === me.id) {
    return NextResponse.json(
      { error: "You cannot delete your own account" },
      { status: 400 }
    );
  }
  if (target.role === "superadmin") {
    return NextResponse.json(
      { error: "Superadmin accounts cannot be deleted" },
      { status: 400 }
    );
  }
  await db.adminUser.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
