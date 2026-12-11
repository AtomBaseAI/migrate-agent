"use client";

// ─── Endpoint Access (admin section) ───
// Presigned-style share links: admins create a named, expiring URL
// (/access/<token>) and visually customize which courses and labs are open
// or locked through it — completely independent of the default public
// hidden/locked setup. A link with "open" on a node exposes that node and
// everything inside it (even publicly hidden/locked labs, modules and
// slides); "lock" makes it visible but locked; unlisted nodes keep their
// default public behavior.

import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import type { Course, EndpointAccess, EndpointOverrides, Lab } from "@/lib/types";
import { parseOverrides } from "@/lib/endpoint-access";
import {
  Plus,
  Copy,
  Pencil,
  Trash2,
  Link2,
  ExternalLink,
  Loader2,
  Lock,
  EyeOff,
} from "lucide-react";

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Failed to load");
  return res.json();
}

// Format a Date for a <input type="datetime-local"> in the local timezone.
function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function EndpointAccessSection() {
  const qc = useQueryClient();
  const endpointsQuery = useQuery({
    queryKey: ["endpoints"],
    queryFn: () => fetchJson<EndpointAccess[]>("/api/endpoints"),
  });
  // Course → lab tree for the per-endpoint access customization dialog.
  const coursesQuery = useQuery({
    queryKey: ["endpoint-tree"],
    queryFn: () =>
      fetchJson<(Course & { labs: Lab[] })[]>("/api/courses?withNested=1&admin=1"),
  });

  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<EndpointAccess | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EndpointAccess | null>(null);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["endpoints"] });
  };

  const toggleActive = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      fetch("/api/endpoints/" + id, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active }),
      }),
    onSuccess: () => {
      invalidate();
      toast({ title: "Endpoint updated" });
    },
    onError: () =>
      toast({ title: "Update failed", variant: "destructive" }),
  });

  const deleteEndpoint = useMutation({
    mutationFn: (id: string) =>
      fetch("/api/endpoints/" + id, { method: "DELETE" }),
    onSuccess: () => {
      invalidate();
      setDeleteTarget(null);
      toast({ title: "Endpoint deleted", description: "Its link no longer works." });
    },
    onError: () =>
      toast({ title: "Delete failed", variant: "destructive" }),
  });

  const copyLink = async (token: string) => {
    const url = `${window.location.origin}/access/${token}`;
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: "Link copied", description: url });
    } catch {
      toast({ title: "Copy failed", description: url, variant: "destructive" });
    }
  };

  const endpoints = endpointsQuery.data ?? [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-xl text-xs text-muted-foreground">
          Create expiring share links that can open labs, modules and slides
          even when they are publicly locked — without changing the default
          public access setup.
        </p>
        <Button size="sm" className="gap-1.5" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" /> New endpoint
        </Button>
      </div>

      {endpointsQuery.isLoading ? (
        <div className="space-y-2">
          {[...Array(2)].map((_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : endpoints.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No endpoints yet. Create one to generate a customizable share link.
        </p>
      ) : (
        <div className="space-y-2">
          {endpoints.map((ep) => {
            const expired = new Date(ep.expiresAt).getTime() <= Date.now();
            return (
              <div
                key={ep.id}
                className="flex flex-wrap items-center gap-3 border p-3 transition hover:border-primary/40 hover:bg-muted/30"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center bg-primary/10">
                  <Link2 className="h-4 w-4 text-primary" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {ep.name}
                    {expired ? (
                      <Badge variant="destructive" className="text-[9px] uppercase">
                        Expired
                      </Badge>
                    ) : ep.active ? (
                      <Badge className="bg-emerald-600 text-[9px] uppercase text-white">
                        Active
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="text-[9px] uppercase">
                        Disabled
                      </Badge>
                    )}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    /access/{ep.token} · expires {formatDate(ep.expiresAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Switch
                    checked={ep.active}
                    disabled={expired}
                    onCheckedChange={(v) =>
                      toggleActive.mutate({ id: ep.id, active: v })
                    }
                    aria-label="Toggle endpoint active"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                    onClick={() => copyLink(ep.token)}
                  >
                    <Copy className="h-3.5 w-3.5" /> Copy link
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-8 w-8"
                    title="Open link"
                    onClick={() =>
                      window.open(`/access/${ep.token}`, "_blank")
                    }
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-8 w-8"
                    title="Customize access"
                    onClick={() => setEditTarget(ep)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-destructive"
                    title="Delete endpoint"
                    onClick={() => setDeleteTarget(ep)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {createOpen && (
        <CreateEndpointDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          onCreated={(ep) => {
            invalidate();
            setEditTarget(ep);
          }}
        />
      )}

      {editTarget && (
        <EditEndpointDialog
          endpoint={editTarget}
          courses={coursesQuery.data ?? []}
          coursesLoading={coursesQuery.isLoading}
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          onSaved={invalidate}
        />
      )}

      {/* Delete confirmation */}
      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete endpoint?</AlertDialogTitle>
            <AlertDialogDescription>
              “{deleteTarget?.name}” will be permanently deleted and its link
              (/access/{deleteTarget?.token}) will stop working immediately.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteTarget && deleteEndpoint.mutate(deleteTarget.id)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90 text-white cursor-pointer"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ─── Create dialog: name + expiry ───
function CreateEndpointDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (endpoint: EndpointAccess) => void;
}) {
  const defaultExpiry = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return toLocalInputValue(d);
  }, []);
  const [name, setName] = useState("");
  const [expires, setExpires] = useState(defaultExpiry);
  const [saving, setSaving] = useState(false);

  const create = async () => {
    if (!name.trim()) {
      toast({ title: "Name is required", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/endpoints", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, expiresAt: new Date(expires).toISOString() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Create failed");
      toast({ title: "Endpoint created", description: "Customize which courses and labs it opens." });
      onOpenChange(false);
      onCreated(data as EndpointAccess);
    } catch (err) {
      toast({
        title: "Create failed",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New endpoint access link</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label className="text-xs">Name</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Batch 2026 — DevOps cohort"
              className="mt-1"
            />
          </div>
          <div>
            <Label className="text-xs">Expires at</Label>
            <Input
              type="datetime-local"
              value={expires}
              onChange={(e) => setExpires(e.target.value)}
              className="mt-1"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">
              The link stops working after this moment. You can change it later.
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} className="cursor-pointer">
            Cancel
          </Button>
          <Button onClick={create} disabled={saving} className="gap-2 cursor-pointer">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Create endpoint
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Edit dialog: rename / re-date + per-course & per-lab access overrides ───
function EditEndpointDialog({
  endpoint,
  courses,
  coursesLoading,
  onOpenChange,
  onSaved,
}: {
  endpoint: EndpointAccess;
  courses: (Course & { labs: Lab[] })[];
  coursesLoading: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(endpoint.name);
  const [expires, setExpires] = useState(toLocalInputValue(new Date(endpoint.expiresAt)));
  const [overrides, setOverrides] = useState<EndpointOverrides>(() =>
    parseOverrides(endpoint.overrides)
  );
  const [saving, setSaving] = useState(false);

  const setOverride = (id: string, value: "inherit" | "open" | "lock") => {
    setOverrides((prev) => {
      const next = { ...prev };
      if (value === "inherit") delete next[id];
      else next[id] = value;
      return next;
    });
  };

  const save = async () => {
    if (!name.trim()) {
      toast({ title: "Name is required", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/endpoints/" + endpoint.id, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          expiresAt: new Date(expires).toISOString(),
          overrides,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Save failed");
      toast({ title: "Endpoint saved", description: "Access customization is live." });
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({
        title: "Save failed",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Customize access — {endpoint.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label className="text-xs">Name</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Expires at</Label>
              <Input
                type="datetime-local"
                value={expires}
                onChange={(e) => setExpires(e.target.value)}
                className="mt-1"
              />
            </div>
          </div>

          <div className="border">
            <p className="border-b bg-muted/40 px-3 py-2 text-xs font-semibold">
              Courses &amp; labs access through this link
            </p>
            <div className="max-h-[320px] overflow-y-auto p-3">
              {coursesLoading ? (
                <div className="space-y-2">
                  {[...Array(3)].map((_, i) => (
                    <Skeleton key={i} className="h-10 w-full" />
                  ))}
                </div>
              ) : courses.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  No courses yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {courses.map((course) => (
                    <div key={course.id} className="space-y-1">
                      <AccessRow
                        label={course.title}
                        hidden={course.hidden}
                        locked={course.locked}
                        value={overrides[course.id] ?? "inherit"}
                        onChange={(v) => setOverride(course.id, v)}
                      />
                      <div className="ml-6 space-y-1 border-l pl-3">
                        {course.labs.map((lab) => (
                          <AccessRow
                            key={lab.id}
                            label={lab.title}
                            hidden={lab.hidden}
                            locked={lab.locked}
                            value={overrides[lab.id] ?? "inherit"}
                            onChange={(v) => setOverride(lab.id, v)}
                          />
                        ))}
                        {course.labs.length === 0 && (
                          <p className="py-1 text-[11px] text-muted-foreground">No labs</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <p className="border-t bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
              <strong>Default</strong> keeps the public setup · <strong>Open</strong> exposes
              the node and everything inside it, even if publicly hidden or locked ·{" "}
              <strong>Locked</strong> shows it but blocks access.
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} className="cursor-pointer">
            Cancel
          </Button>
          <Button onClick={save} disabled={saving} className="gap-2 cursor-pointer">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save endpoint
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// One row of the access customization tree: node label, its public flags,
// and the 3-state override select for this endpoint.
function AccessRow({
  label,
  hidden,
  locked,
  value,
  onChange,
}: {
  label: string;
  hidden: boolean;
  locked: boolean;
  value: "inherit" | "open" | "lock";
  onChange: (v: "inherit" | "open" | "lock") => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border bg-background px-2 py-1.5">
      <span className="flex min-w-0 items-center gap-2 text-sm">
        <span className="truncate">{label}</span>
        {hidden && (
          <Badge variant="secondary" className="gap-1 text-[9px] uppercase">
            <EyeOff className="h-2.5 w-2.5" /> Hidden
          </Badge>
        )}
        {locked && (
          <Badge variant="secondary" className="gap-1 text-[9px] uppercase">
            <Lock className="h-2.5 w-2.5" /> Locked
          </Badge>
        )}
      </span>
      <Select value={value} onValueChange={(v) => onChange(v as "inherit" | "open" | "lock")}>
        <SelectTrigger className="h-7 w-[120px] shrink-0 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="inherit" className="text-xs">Default</SelectItem>
          <SelectItem value="open" className="text-xs">Open</SelectItem>
          <SelectItem value="lock" className="text-xs">Locked</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}
