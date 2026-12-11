const { scryptSync, timingSafeEqual } = require("crypto");
const { PrismaClient } = require("@prisma/client");
const db = new PrismaClient();
(async () => {
  const users = await db.adminUser.findMany({ select: { email: true, role: true, password: true } });
  for (const u of users) {
    const [salt, hash] = u.password.split(":");
    const ok = salt && hash ? (() => {
      const c = scryptSync("Mr@1811321", salt, 64);
      return c.length === Buffer.from(hash, "hex").length && timingSafeEqual(c, Buffer.from(hash, "hex"));
    })() : false;
    console.log(u.email, u.role, "pwd-match:", ok);
  }
  await db.$disconnect();
})();
