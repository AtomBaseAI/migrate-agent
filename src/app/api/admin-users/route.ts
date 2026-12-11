import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireSuperAdmin } from "@/lib/auth";
import { hashPassword } from "@/lib/password";

// Public shape — never leak password hashes to the client.
function toPublicUser(u: {
  id: string;
  email: string;
  name: string;
  role: string;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

const ROLES = ["admin", "superadmin"];

// GET /api/admin-users — list admin accounts (superadmin only)
export async function GET() {
  if (!(await requireSuperAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const users = await db.adminUser.findMany({
    orderBy: [{ role: "desc" }, { createdAt: "asc" }], // superadmins first
  });
  return NextResponse.json(users.map(toPublicUser));
}

// POST /api/admin-users — create an admin account (superadmin only)
export async function POST(req: NextRequest) {
  if (!(await requireSuperAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { email, name, password, role } = await req.json();

  const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  const cleanName = typeof name === "string" ? name.trim() : "";
  const cleanRole = role === "superadmin" ? "superadmin" : "admin";

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return NextResponse.json({ error: "A valid email is required" }, { status: 400 });
  }
  if (!cleanName) {
    return NextResponse.json({ error: "Name is required" }, { status: 400 });
  }
  if (typeof password !== "string" || password.length < 8) {
    return NextResponse.json(
      { error: "Password must be at least 8 characters" },
      { status: 400 }
    );
  }
  if (!ROLES.includes(cleanRole)) {
    return NextResponse.json({ error: "Invalid role" }, { status: 400 });
  }

  const existing = await db.adminUser.findUnique({ where: { email: cleanEmail } });
  if (existing) {
    return NextResponse.json(
      { error: "An account with this email already exists" },
      { status: 409 }
    );
  }

  const user = await db.adminUser.create({
    data: {
      email: cleanEmail,
      name: cleanName,
      password: hashPassword(password),
      role: cleanRole,
    },
  });
  return NextResponse.json(toPublicUser(user), { status: 201 });
}
