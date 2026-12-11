import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseOverrides, resolveEndpointAccess } from "@/lib/endpoint-access";

// ─── Endpoint Access: public browse tree for a share link ───
// GET /api/access/[token]
// Validates the token (exists, active, not expired) and returns the full
// course → lab → module tree with each node's access resolved through the
// endpoint's overrides ("open" | "lock" per course/lab). This is completely
// independent of the default public access setup: nodes forced "open" are
// included and unlocked even when publicly hidden/locked.
// Never exposes admin-only data; expired/invalid links get valid:false.

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  const endpoint = await db.endpointAccess.findUnique({ where: { token } });
  if (!endpoint) {
    return NextResponse.json({ valid: false, reason: "not_found" as const }, { status: 404 });
  }
  if (!endpoint.active) {
    return NextResponse.json({
      valid: false,
      reason: "inactive" as const,
      endpoint: { name: endpoint.name, expiresAt: endpoint.expiresAt },
    });
  }
  const expired = endpoint.expiresAt.getTime() <= Date.now();
  if (expired) {
    return NextResponse.json({
      valid: false,
      reason: "expired" as const,
      endpoint: { name: endpoint.name, expiresAt: endpoint.expiresAt },
    });
  }

  const overrides = parseOverrides(endpoint.overrides);

  const courses = await db.course.findMany({
    orderBy: { order: "asc" },
    include: {
      group: true,
      labs: {
        orderBy: { order: "asc" },
        include: {
          modules: {
            orderBy: { order: "asc" },
            include: { _count: { select: { steps: true } } },
          },
        },
      },
    },
  });

  const payload = courses
    // Resolve course access under this endpoint; hidden courses are excluded
    // unless an override forces them open (resolveEndpointAccess handles it).
    .map((course) => {
      const cAcc = resolveEndpointAccess(overrides, course.id, course.hidden, course.locked);
      if (cAcc.hidden) return null;
      const courseOv = overrides[course.id];
      return {
        id: course.id,
        title: course.title,
        icon: course.icon,
        color: course.color,
        locked: cAcc.locked,
        group: course.group
          ? { name: course.group.name, icon: course.group.icon, color: course.group.color }
          : null,
        labs: course.labs
          .map((lab) => {
            const lAcc = resolveEndpointAccess(overrides, lab.id, lab.hidden, lab.locked);
            // A locked course locks every lab inside it (they stay visible so
            // users can see what exists, matching the public locked semantics).
            const locked = lAcc.locked || cAcc.locked;
            if (lAcc.hidden) return null;
            const labOv = overrides[lab.id];
            const forceOpen = courseOv === "open" || labOv === "open";
            const forceLock = courseOv === "lock" || labOv === "lock";
            return {
              id: lab.id,
              title: lab.title,
              locked,
              linkType: lab.linkType,
              linkUrl: lab.linkUrl,
              modules: lab.modules
                .map((mod) => {
                  // Modules inherit the endpoint overrides of their ancestors:
                  // an "open" course/lab exposes every module and slide inside
                  // (even publicly hidden/locked ones); "lock" locks them all;
                  // otherwise the module's own public flags apply.
                  let modLocked: boolean;
                  let visible: boolean;
                  if (forceLock) {
                    modLocked = true;
                    visible = true;
                  } else if (forceOpen) {
                    modLocked = false;
                    visible = true;
                  } else {
                    visible = !mod.hidden;
                    modLocked = locked || mod.locked;
                  }
                  if (!visible) return null;
                  return {
                    id: mod.id,
                    title: mod.title,
                    locked: modLocked,
                    stepCount: mod._count?.steps ?? 0,
                    overview: mod.overview,
                    flowHidden: mod.flowHidden,
                    outputHidden: mod.outputHidden,
                    explanationHidden: mod.explanationHidden,
                  };
                })
                .filter((m): m is NonNullable<typeof m> => m !== null),
            };
          })
          .filter((l): l is NonNullable<typeof l> => l !== null),
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  return NextResponse.json({
    valid: true,
    endpoint: { name: endpoint.name, expiresAt: endpoint.expiresAt },
    courses: payload,
  });
}
