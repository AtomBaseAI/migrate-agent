import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { db } from "@/lib/db";
import { ensureSuperAdmin, verifyPassword } from "@/lib/password";

// Roles: "superadmin" manages admin accounts, "admin" manages content.
// Accounts live in the AdminUser table (hashed with scrypt, see lib/password).
export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt" },
  providers: [
    CredentialsProvider({
      name: "Admin",
      credentials: {
        email: { label: "Email", type: "email", placeholder: "superadmin@atomcode.dev" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;
        // Make sure the seeded super-admin exists so the panel is never locked out.
        await ensureSuperAdmin();
        const user = await db.adminUser.findUnique({
          where: { email: credentials.email.trim().toLowerCase() },
        });
        if (!user) return null;
        if (!verifyPassword(credentials.password, user.password)) return null;
        return { id: user.id, email: user.email, name: user.name, role: user.role };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.role = (user as { role?: string }).role ?? "admin";
        token.uid = user.id;
        token.email = user.email ?? token.email;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        const su = session.user as { role?: string; id?: string };
        su.role = (token.role as string) ?? "admin";
        su.id = token.uid as string | undefined;
      }
      return session;
    },
  },
  pages: {
    // We use a custom in-page login dialog instead of a dedicated page
    signIn: "/",
  },
};

// Helper for API routes to check an admin session ("admin" or "superadmin")
export async function requireAdmin(): Promise<boolean> {
  const { getServerSession } = await import("next-auth");
  const session = await getServerSession(authOptions);
  return !!session?.user;
}

// Helper for API routes that must only be callable by a superadmin
export async function requireSuperAdmin(): Promise<boolean> {
  const { getServerSession } = await import("next-auth");
  const session = await getServerSession(authOptions);
  const role = (session?.user as { role?: string } | undefined)?.role;
  return role === "superadmin";
}

// Current authenticated admin's id + role (null when signed out)
export async function currentAdmin(): Promise<{ id: string | null; role: string | null }> {
  const { getServerSession } = await import("next-auth");
  const session = await getServerSession(authOptions);
  const user = session?.user as { id?: string; role?: string } | undefined;
  return { id: user?.id ?? null, role: user?.role ?? null };
}
