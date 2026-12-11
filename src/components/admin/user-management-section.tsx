"use client";

import { useState } from "react";
import { useSession } from "next-auth/react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { toast } from "@/hooks/use-toast";
import type { AdminUser } from "@/lib/types";
import {
  KeyRound,
  Loader2,
  Pencil,
  ShieldCheck,
  Trash2,
  UserPlus,
  UserRound,
} from "lucide-react";

type SessionUser = {
  role?: string;
  id?: string;
  email?: string;
  name?: string;
};

function RoleBadge({ role }: { role: string }) {
  if (role === "superadmin") {
    return (
      <Badge className="gap-1 bg-violet-500/15 text-violet-700 dark:text-violet-300">
        <ShieldCheck className="h-3 w-3" /> Superadmin
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="gap-1">
      <UserRound className="h-3 w-3" /> Admin
    </Badge>
  );
}

// ─── My Account: every signed-in admin can rename themselves & reset password ───
function MyAccountCard({ me }: { me: SessionUser }) {
  const qc = useQueryClient();
  const meQuery = useQuery({
    queryKey: ["admin-me"],
    queryFn: () =>
      fetch("/api/admin-users/me").then((r) => {
        if (!r.ok) throw new Error("Failed to load");
        return r.json() as Promise<AdminUser>;
      }),
  });

  const [name, setName] = useState("");
  const [hydrated, setHydrated] = useState<string | null>(null);
  if (meQuery.data && hydrated !== meQuery.data.id) {
    setHydrated(meQuery.data.id);
    setName(meQuery.data.name);
  }

  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");

  const patchMe = useMutation({
    mutationFn: (body: Record<string, string>) =>
      fetch("/api/admin-users/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }).then(async (r) => {
        if (!r.ok) {
          const err = await r.json().catch(() => ({}));
          throw new Error(err.error || "Update failed");
        }
        return r.json();
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-me"] });
      toast({ title: "Account updated", description: "Changes are saved." });
    },
    onError: (e: Error) => {
      toast({ title: "Update failed", description: e.message, variant: "destructive" });
    },
  });

  const saveName = () => {
    if (!name.trim()) {
      toast({ title: "Name cannot be empty", variant: "destructive" });
      return;
    }
    patchMe.mutate({ name });
  };

  const savePassword = () => {
    if (newPw.length < 8) {
      toast({ title: "New password must be at least 8 characters", variant: "destructive" });
      return;
    }
    if (newPw !== confirmPw) {
      toast({ title: "Passwords do not match", variant: "destructive" });
      return;
    }
    patchMe.mutate(
      { currentPassword: currentPw, newPassword: newPw },
      {
        onSuccess: () => {
          setCurrentPw("");
          setNewPw("");
          setConfirmPw("");
        },
      }
    );
  };

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-3">
        <div>
          <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Display name
          </Label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={meQuery.data?.name ?? me.name ?? ""}
            className="mt-1"
          />
        </div>
        <div className="text-xs text-muted-foreground">{me.email ?? meQuery.data?.email}</div>
        <Button onClick={saveName} disabled={patchMe.isPending} className="gap-1.5">
          {patchMe.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
          Save name
        </Button>
      </div>
      <div className="space-y-3">
        <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Reset my password
        </Label>
        <Input
          type="password"
          value={currentPw}
          onChange={(e) => setCurrentPw(e.target.value)}
          placeholder="Current password"
          autoComplete="current-password"
        />
        <Input
          type="password"
          value={newPw}
          onChange={(e) => setNewPw(e.target.value)}
          placeholder="New password (min 8 characters)"
          autoComplete="new-password"
        />
        <Input
          type="password"
          value={confirmPw}
          onChange={(e) => setConfirmPw(e.target.value)}
          placeholder="Confirm new password"
          autoComplete="new-password"
        />
        <Button onClick={savePassword} disabled={patchMe.isPending || !currentPw || !newPw} className="gap-1.5">
          {patchMe.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
          Update password
        </Button>
      </div>
    </div>
  );
}

// ─── Add / edit dialogs ───
function AddUserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("admin");

  const create = useMutation({
    mutationFn: () =>
      fetch("/api/admin-users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password, role }),
      }).then(async (r) => {
        if (!r.ok) {
          const err = await r.json().catch(() => ({}));
          throw new Error(err.error || "Failed to create account");
        }
        return r.json();
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      toast({ title: "Account created", description: `${name} can now sign in.` });
      setName("");
      setEmail("");
      setPassword("");
      setRole("admin");
      onOpenChange(false);
    },
    onError: (e: Error) => {
      toast({ title: "Failed to create account", description: e.message, variant: "destructive" });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add admin account</DialogTitle>
          <DialogDescription>
            Admins manage content. Superadmins also manage admin accounts.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <div>
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" />
          </div>
          <div>
            <Label>Email</Label>
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@example.com"
            />
          </div>
          <div>
            <Label>Password</Label>
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 8 characters"
              autoComplete="new-password"
            />
          </div>
          <div>
            <Label>Role</Label>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger className="mt-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="admin">Admin — content only</SelectItem>
                <SelectItem value="superadmin">Superadmin — manage admins</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} className="cursor-pointer">
            Cancel
          </Button>
          <Button
            onClick={() => create.mutate()}
            disabled={create.isPending || !name.trim() || !email.trim() || password.length < 8}
            className="gap-1.5"
          >
            {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
            Create account
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditUserDialog({
  user,
  open,
  onOpenChange,
}: {
  user: AdminUser | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [role, setRole] = useState("admin");
  const [hydratedId, setHydratedId] = useState<string | null>(null);
  if (user && open && hydratedId !== user.id) {
    setHydratedId(user.id);
    setName(user.name);
    setRole(user.role);
  }

  const patch = useMutation({
    mutationFn: (body: Record<string, string>) =>
      fetch(`/api/admin-users/${user?.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }).then(async (r) => {
        if (!r.ok) {
          const err = await r.json().catch(() => ({}));
          throw new Error(err.error || "Update failed");
        }
        return r.json();
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      toast({ title: "Account updated" });
      onOpenChange(false);
    },
    onError: (e: Error) => {
      toast({ title: "Update failed", description: e.message, variant: "destructive" });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit account</DialogTitle>
          <DialogDescription>{user?.email}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <div>
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <Label>Role</Label>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger className="mt-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="admin">Admin — content only</SelectItem>
                <SelectItem value="superadmin">Superadmin — manage admins</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} className="cursor-pointer">
            Cancel
          </Button>
          <Button onClick={() => patch.mutate({ name, role })} disabled={patch.isPending} className="gap-1.5">
            {patch.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResetPasswordDialog({
  user,
  open,
  onOpenChange,
}: {
  user: AdminUser | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  const reset = useMutation({
    mutationFn: () =>
      fetch(`/api/admin-users/${user?.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      }).then(async (r) => {
        if (!r.ok) {
          const err = await r.json().catch(() => ({}));
          throw new Error(err.error || "Reset failed");
        }
        return r.json();
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      toast({ title: "Password reset", description: `${user?.name} can sign in with the new password.` });
      setPassword("");
      setConfirm("");
      onOpenChange(false);
    },
    onError: (e: Error) => {
      toast({ title: "Password reset failed", description: e.message, variant: "destructive" });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reset password</DialogTitle>
          <DialogDescription>
            Set a new password for {user?.name} ({user?.email}).
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="New password (min 8 characters)"
            autoComplete="new-password"
          />
          <Input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="Confirm new password"
            autoComplete="new-password"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} className="cursor-pointer">
            Cancel
          </Button>
          <Button
            onClick={() => reset.mutate()}
            disabled={reset.isPending || password.length < 8 || password !== confirm}
            className="gap-1.5"
          >
            {reset.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            Reset password
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Main section ───
export function UserManagementSection() {
  const { data: session } = useSession();
  const me = (session?.user as SessionUser | undefined) ?? {};
  const isSuper = me.role === "superadmin";
  const qc = useQueryClient();

  const usersQuery = useQuery({
    queryKey: ["admin-users"],
    queryFn: () =>
      fetch("/api/admin-users").then((r) => {
        if (!r.ok) throw new Error("Failed to load");
        return r.json() as Promise<AdminUser[]>;
      }),
    enabled: isSuper,
  });

  const [addOpen, setAddOpen] = useState(false);
  const [editUser, setEditUser] = useState<AdminUser | null>(null);
  const [pwUser, setPwUser] = useState<AdminUser | null>(null);
  const [delUser, setDelUser] = useState<AdminUser | null>(null);

  const del = useMutation({
    mutationFn: (user: AdminUser) =>
      fetch(`/api/admin-users/${user.id}`, { method: "DELETE" }).then(async (r) => {
        if (!r.ok) {
          const err = await r.json().catch(() => ({}));
          throw new Error(err.error || "Delete failed");
        }
        return r.json();
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      toast({ title: "Account deleted" });
      setDelUser(null);
    },
    onError: (e: Error) => {
      toast({ title: "Delete failed", description: e.message, variant: "destructive" });
      setDelUser(null);
    },
  });

  return (
    <div className="space-y-5">
      {/* My account — available to every signed-in admin */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <UserRound className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold">My Account</h3>
          <RoleBadge role={me.role ?? "admin"} />
        </div>
        <MyAccountCard me={me} />
      </div>

      {/* Full management — superadmin only */}
      {isSuper && (
        <div className="space-y-3 border-t pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-semibold">Admin Accounts</h3>
              <span className="text-xs text-muted-foreground">
                ({usersQuery.data?.length ?? "…"}) — add, edit, delete or reset passwords
              </span>
            </div>
            <Button onClick={() => setAddOpen(true)} size="sm" className="gap-1.5">
              <UserPlus className="h-4 w-4" /> Add admin
            </Button>
          </div>

          {usersQuery.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : usersQuery.isError ? (
            <p className="py-2 text-sm text-destructive">Failed to load accounts.</p>
          ) : (
            <div className="overflow-hidden rounded-lg border">
              {usersQuery.data?.map((u, i) => (
                <div
                  key={u.id}
                  className={`flex flex-wrap items-center gap-3 px-3 py-2.5 ${
                    i > 0 ? "border-t" : ""
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                      <span className="truncate">{u.name}</span>
                      {u.id === me.id && (
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-primary">
                          You
                        </span>
                      )}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{u.email}</p>
                  </div>
                  <RoleBadge role={u.role} />
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      title="Edit account"
                      onClick={() => setEditUser(u)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      title="Reset password"
                      onClick={() => setPwUser(u)}
                    >
                      <KeyRound className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      title={
                        u.id === me.id
                          ? "You cannot delete your own account"
                          : u.role === "superadmin"
                            ? "Superadmin accounts cannot be deleted"
                            : "Delete account"
                      }
                      disabled={u.id === me.id || u.role === "superadmin"}
                      onClick={() => setDelUser(u)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <AddUserDialog open={addOpen} onOpenChange={setAddOpen} />
      <EditUserDialog user={editUser} open={!!editUser} onOpenChange={(v) => !v && setEditUser(null)} />
      <ResetPasswordDialog user={pwUser} open={!!pwUser} onOpenChange={(v) => !v && setPwUser(null)} />

      {/* Delete confirmation */}
      <AlertDialog open={!!delUser} onOpenChange={(v) => !v && setDelUser(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete admin account?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes the account “{delUser?.name}” ({delUser?.email}). They will
              no longer be able to sign in.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => delUser && del.mutate(delUser)}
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
