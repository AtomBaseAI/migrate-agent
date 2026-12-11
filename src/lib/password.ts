import { randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { db } from "@/lib/db";

// Password hashing for admin accounts.
// We use Node's built-in scrypt (no native deps) and store hashes in the
// portable "salt:hash" hex form inside AdminUser.password.
const KEY_LENGTH = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, KEY_LENGTH).toString("hex");
  return `${salt}:${hash}`;
}

// Constant-time comparison to avoid timing attacks.
export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const candidate = scryptSync(password, salt, KEY_LENGTH);
  const expected = Buffer.from(hash, "hex");
  if (candidate.length !== expected.length) return false;
  return timingSafeEqual(candidate, expected);
}

// Seeded super-admin credentials (bootstrap account).
// It is created on first login attempt if missing; an existing row is never
// overwritten, so a password changed later through the UI survives restarts.
const SUPERADMIN_EMAIL = "superadmin@atomcode.dev";
const SUPERADMIN_PASSWORD = "Mr@1811321";
const SUPERADMIN_NAME = "Atom Admin";

export async function ensureSuperAdmin(): Promise<void> {
  const existing = await db.adminUser.findUnique({
    where: { email: SUPERADMIN_EMAIL },
  });
  if (existing) return;
  await db.adminUser.create({
    data: {
      email: SUPERADMIN_EMAIL,
      name: SUPERADMIN_NAME,
      password: hashPassword(SUPERADMIN_PASSWORD),
      role: "superadmin",
    },
  });
}
