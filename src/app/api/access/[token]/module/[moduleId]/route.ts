import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseOverrides, resolveEndpointAccess } from "@/lib/endpoint-access";

// ─── Endpoint Access: full module content for a share link ───
// GET /api/access/[token]/module/[moduleId]
// Returns a module with its steps (procedure slides) when the endpoint link
// grants access. Access is resolved through the endpoint's course/lab
// overrides: an "open" override exposes the module even when it (or an
// ancestor) is publicly hidden or locked; "lock" always denies. The response
// embeds the course accent color so the viewer can style slides.

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ token: string; moduleId: string }> }
) {
  const { token, moduleId } = await params;

  const endpoint = await db.endpointAccess.findUnique({ where: { token } });
  if (!endpoint || !endpoint.active) {
    return NextResponse.json({ error: "Invalid link" }, { status: 404 });
  }
  if (endpoint.expiresAt.getTime() <= Date.now()) {
    return NextResponse.json({ error: "Link expired" }, { status: 410 });
  }

  const overrides = parseOverrides(endpoint.overrides);

  const mod = await db.module.findUnique({
    where: { id: moduleId },
    include: {
      lab: { include: { course: { include: { group: true } } } },
      steps: { orderBy: { order: "asc" } },
    },
  });
  if (!mod) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const courseAcc = resolveEndpointAccess(
    overrides, mod.lab.course.id, mod.lab.course.hidden, mod.lab.course.locked
  );
  const labAcc = resolveEndpointAccess(
    overrides, mod.lab.id, mod.lab.hidden, mod.lab.locked
  );

  // A hidden ancestor (unless forced open) means the module isn't reachable
  // through this link at all.
  if (courseAcc.hidden || labAcc.hidden) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const courseOv = overrides[mod.lab.course.id];
  const labOv = overrides[mod.lab.id];
  const forceOpen = courseOv === "open" || labOv === "open";
  const forceLock = courseOv === "lock" || labOv === "lock";

  const locked = forceLock || courseAcc.locked || labAcc.locked ||
    (!forceOpen && mod.locked);
  if (locked) {
    return NextResponse.json({ error: "Locked" }, { status: 403 });
  }

  return NextResponse.json({
    ...mod,
    courseTitle: mod.lab.course.title,
    labTitle: mod.lab.title,
    accent: mod.lab.course.group?.color ?? mod.lab.course.color ?? undefined,
  });
}
