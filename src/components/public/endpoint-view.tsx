"use client";

// ─── Endpoint Access viewer (public share-link page) ───
// Rendered at /access/<token>. Lets a holder browse courses → labs → modules
// → slides through the endpoint's overrides: anything marked "open" in the
// admin's Endpoint Access setup is visible and openable here even when it is
// publicly hidden or locked. Nothing else differs from the normal public
// browsing experience.

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { SlideViewer } from "@/components/lab/slide-viewer";
import type { Course, CourseGroup, FlowNode, Lab, LabLinkType, Module, Step } from "@/lib/types";
import { DEFAULT_ACCENT, hasOverviewSlide } from "@/lib/types";
import {
  ChevronRight,
  FlaskConical,
  Layers,
  Presentation,
  ListOrdered,
  BookText,
  BookOpen,
  Play as PlayIcon,
  FileArchive,
  Globe as GlobeIcon,
  Lock,
  Link2,
  Clock,
  Ban,
  ExternalLink,
} from "lucide-react";
import { cn } from "@/lib/utils";

// Tree returned by GET /api/access/[token] (trimmed shapes + resolved flags).
type EndpointTreeCourse = {
  id: string;
  title: string;
  icon: string | null;
  color: string | null;
  locked: boolean;
  group: { name: string; icon: string | null; color: string | null } | null;
  labs: EndpointTreeLab[];
};
type EndpointTreeLab = {
  id: string;
  title: string;
  locked: boolean;
  linkType: LabLinkType;
  linkUrl: string | null;
  modules: EndpointTreeModule[];
};
type EndpointTreeModule = {
  id: string;
  title: string;
  locked: boolean;
  stepCount: number;
  overview: string | null;
  flowHidden: boolean;
  outputHidden: boolean;
  explanationHidden: boolean;
};

type TreeResponse = {
  valid: boolean;
  reason?: "not_found" | "inactive" | "expired";
  endpoint?: { name: string; expiresAt: string };
  courses?: EndpointTreeCourse[];
};

// Module detail returned by GET /api/access/[token]/module/[moduleId].
type EndpointModuleDetail = Module & {
  steps: Step[];
  courseTitle: string;
  labTitle: string;
  accent?: string;
};

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Failed to load");
  return res.json();
}

export function EndpointView({ token }: { token: string }) {
  const treeQuery = useQuery({
    queryKey: ["endpoint-access", token],
    queryFn: () => fetchJson<TreeResponse>("/api/access/" + token),
    retry: false,
  });

  // Browsing position inside the endpoint tree (local state — the share URL
  // itself is the addressable resource).
  const [courseId, setCourseId] = useState<string | null>(null);
  const [labId, setLabId] = useState<string | null>(null);
  const [moduleId, setModuleId] = useState<string | null>(null);

  const courses = treeQuery.data?.courses ?? [];
  const course = courses.find((c) => c.id === courseId) ?? null;
  const lab = course?.labs.find((l) => l.id === labId) ?? null;

  const moduleDetailQuery = useQuery({
    queryKey: ["endpoint-module", token, moduleId],
    queryFn: () =>
      fetchJson<EndpointModuleDetail>(`/api/access/${token}/module/${moduleId}`),
    enabled: !!moduleId,
  });

  // Accent color: the course group's color (same rule as the public view).
  const accentOf = (c: EndpointTreeCourse | null): string =>
    c?.group?.color ?? c?.color ?? DEFAULT_ACCENT;

  const groupCrumb = (
    group?: EndpointTreeCourse["group"],
  ): { label: string; onClick?: () => void }[] =>
    group ? [{ label: group.name, onClick: () => setCourseId(null) }] : [];

  // ── Invalid link states ──
  if (treeQuery.data && !treeQuery.data.valid) {
    const reason = treeQuery.data.reason;
    const meta = {
      not_found: {
        icon: Ban,
        title: "Link not found",
        description: "This access link doesn't exist or was deleted by the administrator.",
      },
      inactive: {
        icon: Ban,
        title: "Link disabled",
        description: "This access link has been disabled by the administrator.",
      },
      expired: {
        icon: Clock,
        title: "Link expired",
        description: `This access link expired on ${
          treeQuery.data.endpoint?.expiresAt
            ? new Date(treeQuery.data.endpoint.expiresAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
            : "its expiry date"
        }. Ask your administrator for a new one.`,
      },
    }[reason ?? "not_found"];
    const Icon = meta.icon;
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed py-20 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-muted">
          <Icon className="h-7 w-7 text-muted-foreground" />
        </div>
        <h1 className="text-lg font-semibold">{meta.title}</h1>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">{meta.description}</p>
      </div>
    );
  }

  // ── Module slides view ──
  if (moduleId && moduleDetailQuery.data) {
    const detail = moduleDetailQuery.data;
    return (
      <div className="space-y-4">
        <Breadcrumbs
          items={[
            { label: "Courses", onClick: () => setModuleId(null) },
            ...groupCrumb(course?.group),
            ...(course ? [{ label: course.title, onClick: () => setModuleId(null) }] : []),
            ...(lab ? [{ label: lab.title, onClick: () => setModuleId(null) }] : []),
            { label: detail.title },
          ]}
        />
        <SlideViewer
          module={detail}
          courseTitle={detail.courseTitle}
          labTitle={detail.labTitle}
          accent={detail.accent ?? accentOf(course)}
        />
      </div>
    );
  }
  if (moduleId && moduleDetailQuery.isLoading) {
    return <Skeleton className="h-[600px] w-full rounded-2xl" />;
  }

  // ── Module list within a lab ──
  if (labId && lab) {
    return (
      <div className="space-y-6">
        <Breadcrumbs
          items={[
            { label: "Courses", onClick: () => setLabId(null) },
            ...groupCrumb(course?.group),
            ...(course ? [{ label: course.title, onClick: () => setLabId(null) }] : []),
            { label: lab.title },
          ]}
        />
        <div>
          <h1 className="text-2xl font-bold tracking-tight" style={{ color: accentOf(course) }}>
            {lab.title}
          </h1>
        </div>
        {lab.modules.length === 0 ? (
          <EmptyState
            icon={Layers}
            title="No modules"
            description="This lab has no modules available through this link."
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {lab.modules.map((m, i) => {
              const slides =
                m.stepCount +
                (m.explanationHidden ? 0 : 1) +
                (hasOverviewSlide({ overview: m.overview, flowHidden: m.flowHidden }) ? 1 : 0) +
                (m.outputHidden ? 0 : 1);
              return (
                <Card
                  key={m.id}
                  className={cn(
                    "cursor-pointer border p-4 transition hover:border-primary/50 hover:shadow-md",
                    m.locked && "cursor-not-allowed opacity-90"
                  )}
                  onClick={() => !m.locked && setModuleId(m.id)}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <Presentation className="h-5 w-5" style={{ color: accentOf(course) }} />
                    <span className="text-xs text-muted-foreground">Module {i + 1}</span>
                  </div>
                  <h3 className="line-clamp-2 min-h-[2.5rem] text-sm font-semibold leading-tight">
                    {m.title}
                  </h3>
                  <div className="mt-3 flex items-center justify-between">
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                      {slides} slides
                    </span>
                    {m.locked ? (
                      <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                        Locked <Lock className="h-3.5 w-3.5" />
                      </span>
                    ) : (
                      <span
                        className="flex items-center gap-1 text-xs font-medium"
                        style={{ color: accentOf(course) }}
                      >
                        Present <ChevronRight className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // ── Lab list within a course ──
  if (courseId && course) {
    return (
      <div className="space-y-6">
        <Breadcrumbs
          items={[
            { label: "Courses", onClick: () => setCourseId(null) },
            ...groupCrumb(course.group),
            { label: course.title },
          ]}
        />
        <div className="flex items-center gap-3">
          <div
            className="flex h-12 w-12 items-center justify-center rounded-xl text-2xl"
            style={{ background: accentOf(course) + "22" }}
          >
            <BookText className="h-5 w-5" style={{ color: accentOf(course) }} />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">{course.title}</h1>
        </div>
        {course.labs.length === 0 ? (
          <EmptyState
            icon={FlaskConical}
            title="No labs"
            description="This course has no labs available through this link."
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {course.labs.map((l) => (
              <LabCard
                key={l.id}
                lab={l}
                accent={accentOf(course)}
                group={course.group}
                onClick={() => setLabId(l.id)}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  // ── Root: endpoint banner + course grid ──
  return (
    <div className="space-y-6">
      {treeQuery.data?.endpoint && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary/5 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10">
              <Link2 className="h-5 w-5 text-primary" />
            </span>
            <div>
              <p className="text-sm font-semibold">{treeQuery.data.endpoint.name}</p>
              <p className="text-xs text-muted-foreground">
                Shared access link · valid until{" "}
                {new Date(treeQuery.data.endpoint.expiresAt).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </p>
            </div>
          </div>
          <Badge variant="secondary" className="gap-1">
            <BookOpen className="h-3 w-3" /> Shared library
          </Badge>
        </div>
      )}

      {treeQuery.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-40 rounded-2xl" />
          ))}
        </div>
      ) : courses.length === 0 ? (
        <EmptyState
          icon={Link2}
          title="Nothing shared yet"
          description="This access link doesn't include any courses. Ask the administrator to customize its access."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {courses.map((c) => (
            <CourseCard key={c.id} course={c} onClick={() => setCourseId(c.id)} />
          ))}
        </div>
      )}
    </div>
  );
}

function Breadcrumbs({
  items,
}: {
  items: { label: string; onClick?: () => void }[];
}) {
  return (
    <nav className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
      {items.map((item, i) => (
        <span key={i} className="flex items-center gap-1">
          {i > 0 && <ChevronRight className="h-4 w-4" />}
          {item.onClick ? (
            <button
              onClick={item.onClick}
              className="max-w-[200px] truncate rounded px-1 py-0.5 transition hover:bg-muted hover:text-foreground"
            >
              {item.label}
            </button>
          ) : (
            <span className="max-w-[220px] truncate font-medium text-foreground">
              {item.label}
            </span>
          )}
        </span>
      ))}
    </nav>
  );
}

function CourseCard({
  course,
  onClick,
}: {
  course: EndpointTreeCourse;
  onClick: () => void;
}) {
  const accent = course.group?.color ?? course.color ?? DEFAULT_ACCENT;
  return (
    <Card
      className={cn(
        "cursor-pointer border p-5 transition hover:border-primary/50 hover:shadow-md",
        course.locked && "cursor-not-allowed"
      )}
      onClick={() => !course.locked && onClick()}
    >
      <div className="mb-3 flex items-center justify-between">
        <div
          className="flex h-11 w-11 items-center justify-center rounded-xl text-xl"
          style={{ background: accent + "22" }}
        >
          {course.icon || <BookText className="h-5 w-5" style={{ color: accent }} />}
        </div>
        {course.group && (
          <Badge
            variant="secondary"
            className="max-w-[130px] truncate text-[11px]"
            style={{ color: accent }}
          >
            {course.group.name}
          </Badge>
        )}
      </div>
      <h3 className="text-base font-semibold leading-tight">{course.title}</h3>
      <div className="mt-4 flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">
          {course.labs.length} labs
        </span>
        {course.locked ? (
          <span className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
            Course locked <Lock className="h-4 w-4" />
          </span>
        ) : (
          <span className="flex items-center gap-1.5 text-sm font-medium" style={{ color: accent }}>
            Open course <ChevronRight className="h-4 w-4" />
          </span>
        )}
      </div>
    </Card>
  );
}

function LabCard({
  lab,
  accent,
  group,
  onClick,
}: {
  lab: EndpointTreeLab;
  accent: string;
  group: EndpointTreeCourse["group"];
  onClick: () => void;
}) {
  const hasLink = lab.linkType !== "none" && !!lab.linkUrl;
  const LinkIcon =
    lab.linkType === "download"
      ? FileArchive
      : lab.linkType === "watch"
        ? PlayIcon
        : GlobeIcon;
  const linkLabel =
    lab.linkType === "download" ? "Download" : lab.linkType === "watch" ? "Watch" : "Browse";
  return (
    <Card
      className={cn(
        "cursor-pointer border p-5 transition hover:border-primary/50 hover:shadow-md",
        lab.locked && "cursor-not-allowed"
      )}
      onClick={() => !lab.locked && onClick()}
    >
      <div className="mb-3 flex items-center justify-between">
        <div
          className="flex h-10 w-10 items-center justify-center rounded-xl"
          style={{ background: accent + "22", color: accent }}
        >
          <FlaskConical className="h-5 w-5" />
        </div>
        <div className="flex items-center gap-1.5">
          {hasLink && (
            <a
              href={lab.linkUrl!}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1 rounded-md bg-background px-2 py-1 text-xs font-medium transition hover:bg-accent hover:text-white"
            >
              <LinkIcon className="h-3.5 w-3.5" />
              {linkLabel}
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
          {group && (
            <Badge variant="secondary" className="max-w-[110px] truncate text-[11px]" style={{ color: accent }}>
              {group.name}
            </Badge>
          )}
        </div>
      </div>
      <h3 className="line-clamp-2 min-h-[2.5rem] text-sm font-semibold leading-tight">{lab.title}</h3>
      <div className="mt-3 flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">
          {lab.modules.length} modules
        </span>
        {lab.locked ? (
          <span className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
            Lab locked <Lock className="h-4 w-4" />
          </span>
        ) : (
          <span className="flex items-center gap-1.5 text-sm font-medium" style={{ color: accent }}>
            Open lab <ChevronRight className="h-4 w-4" />
          </span>
        )}
      </div>
    </Card>
  );
}

function EmptyState({
  icon: Icon,
  title,
  description,
}: {
  icon: typeof Link2;
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed py-16 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-muted">
        <Icon className="h-7 w-7 text-muted-foreground" />
      </div>
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>
    </div>
  );
}
