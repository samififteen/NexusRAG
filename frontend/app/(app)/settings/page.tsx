"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import {
  Building2,
  Check,
  KeyRound,
  Palette,
  Plus,
  Server,
  ShieldCheck,
  Trash2,
  User as UserIcon,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/layout/page-header";
import { ConfirmDialog } from "@/components/shared/dialogs";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/controls";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { API_BASE_URL, apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "@/lib/theme-context";
import { cn, errorMessage, formatDate, getInitials } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace-context";
import type { HealthStatus, User, Workspace, WorkspaceMember } from "@/types";

const TABS = [
  { value: "profile", label: "Profile", icon: UserIcon },
  { value: "workspace", label: "Workspace", icon: Building2 },
  { value: "members", label: "Members", icon: Users },
  { value: "appearance", label: "Appearance", icon: Palette },
  { value: "system", label: "System", icon: Server },
] as const;

function Notice({
  tone = "info",
  children,
}: {
  tone?: "info" | "error" | "success" | "warning";
  children: ReactNode;
}) {
  const tones = {
    info: "border-border bg-secondary/30 text-muted-foreground",
    error: "border-destructive/30 bg-destructive/8 text-destructive",
    success: "border-emerald-500/30 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300",
    warning: "border-amber-500/30 bg-amber-500/8 text-amber-800 dark:text-amber-200",
  };
  return <p role={tone === "error" ? "alert" : undefined} className={cn("rounded-lg border px-3 py-2 text-xs leading-relaxed", tones[tone])}>{children}</p>;
}

function RoleBadge({ role }: { role: string }) {
  const tone: Record<string, string> = {
    owner: "border-primary/30 bg-primary/10 text-primary",
    admin: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
    member: "border-border bg-secondary text-muted-foreground",
  };
  return <Badge variant="outline" className={cn("capitalize", tone[role] ?? tone.member)}>{role}</Badge>;
}

export default function SettingsPage() {
  const router = useRouter();
  const { user, setUser, logout } = useAuth();
  const { theme, mounted, setTheme } = useTheme();
  const { currentWorkspace, loading: workspaceLoading, refreshWorkspaces, workspaces } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? null;

  const [activeTab, setActiveTab] = useState<string>("profile");

  /* Profile */
  const [fullName, setFullName] = useState(user?.full_name ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  useEffect(() => {
    setFullName(user?.full_name ?? "");
    setEmail(user?.email ?? "");
  }, [user]);

  /* Workspace */
  const canManage = currentWorkspace?.role === "owner" || currentWorkspace?.role === "admin";
  const isOwner = currentWorkspace?.role === "owner";
  const [wsName, setWsName] = useState("");
  const [wsDescription, setWsDescription] = useState("");
  const [wsSaving, setWsSaving] = useState(false);
  const [wsError, setWsError] = useState<string | null>(null);
  const [deleteWorkspaceOpen, setDeleteWorkspaceOpen] = useState(false);

  useEffect(() => {
    setWsName(currentWorkspace?.name ?? "");
    setWsDescription(currentWorkspace?.description ?? "");
    setWsError(null);
  }, [currentWorkspace]);

  /* Members */
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [memberEmail, setMemberEmail] = useState("");
  const [memberRole, setMemberRole] = useState("member");
  const [memberSaving, setMemberSaving] = useState(false);
  const [memberFormError, setMemberFormError] = useState<string | null>(null);
  const [removeMemberTarget, setRemoveMemberTarget] = useState<WorkspaceMember | null>(null);

  const loadMembers = useCallback(async () => {
    if (!workspaceId) {
      setMembers([]);
      return;
    }
    setMembersLoading(true);
    setMembersError(null);
    try {
      const list = await apiFetch<WorkspaceMember[]>(`/workspaces/${workspaceId}/members`);
      setMembers(list);
    } catch (error) {
      setMembersError(errorMessage(error));
    } finally {
      setMembersLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void loadMembers();
    setMemberEmail("");
    setMemberFormError(null);
  }, [loadMembers]);

  /* System health */
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);

  const loadHealth = useCallback(async () => {
    setHealthLoading(true);
    setHealthError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/health`);
      if (!response.ok) throw new Error(`Health check returned ${response.status}.`);
      setHealth((await response.json()) as HealthStatus);
    } catch (error) {
      setHealthError(errorMessage(error));
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "system" && !health) void loadHealth();
  }, [activeTab, health, loadHealth]);

  /* --------------------------------- Actions -------------------------------- */
  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    if (!fullName.trim() || !email.trim()) {
      setProfileError("Full name and email are required.");
      return;
    }
    setProfileSaving(true);
    setProfileError(null);
    try {
      const updated = await apiFetch<User>("/users/me", {
        method: "PATCH",
        body: { full_name: fullName.trim(), email: email.trim() },
      });
      setUser(updated);
      toast.success("Profile updated");
    } catch (error) {
      setProfileError(errorMessage(error));
    } finally {
      setProfileSaving(false);
    }
  };

  const savePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (!currentPassword || !newPassword) {
      setPasswordError("Enter your current password and a new password.");
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError("The new password must be at least 8 characters.");
      return;
    }
    if (newTextLengthExceeded(newPassword)) {
      setPasswordError("The new password must be 72 bytes or fewer.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("The new password and confirmation do not match.");
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError("The new password must be different from the current password.");
      return;
    }
    setPasswordSaving(true);
    setPasswordError(null);
    try {
      await apiFetch<{ message: string }>("/users/me/password", {
        method: "POST",
        body: { current_password: currentPassword, new_password: newPassword },
      });
      toast.success("Password changed. Sign in again with your new password.");
      await logout().catch(() => undefined);
      router.replace("/login");
    } catch (error) {
      setPasswordError(errorMessage(error));
    } finally {
      setPasswordSaving(false);
    }
  };

  const saveWorkspace = async (event: FormEvent) => {
    event.preventDefault();
    if (!workspaceId || !canManage) return;
    if (!wsName.trim()) {
      setWsError("Workspace name is required.");
      return;
    }
    setWsSaving(true);
    setWsError(null);
    try {
      await apiFetch<Workspace>(`/workspaces/${workspaceId}`, {
        method: "PATCH",
        body: { name: wsName.trim(), description: wsDescription.trim() },
      });
      await refreshWorkspaces();
      toast.success("Workspace updated");
    } catch (error) {
      setWsError(errorMessage(error));
    } finally {
      setWsSaving(false);
    }
  };

  const deleteWorkspace = async () => {
    if (!workspaceId || !isOwner) return;
    try {
      await apiFetch(`/workspaces/${workspaceId}`, { method: "DELETE" });
      toast.success("Workspace deleted");
      await refreshWorkspaces();
      router.replace("/dashboard");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const addMember = async (event: FormEvent) => {
    event.preventDefault();
    if (!workspaceId) return;
    if (!memberEmail.trim()) {
      setMemberFormError("Enter the email of an existing NexusRAG user.");
      return;
    }
    setMemberSaving(true);
    setMemberFormError(null);
    try {
      const created = await apiFetch<WorkspaceMember>(`/workspaces/${workspaceId}/members`, {
        method: "POST",
        body: { email: memberEmail.trim(), role: memberRole },
      });
      setMembers((current) => [...current, created]);
      setMemberEmail("");
      setMemberRole("member");
      toast.success(`${created.email ?? "User"} added to the workspace`);
    } catch (error) {
      setMemberFormError(errorMessage(error));
    } finally {
      setMemberSaving(false);
    }
  };

  const removeMember = async () => {
    if (!workspaceId || !removeMemberTarget) return;
    try {
      await apiFetch(`/workspaces/${workspaceId}/members/${removeMemberTarget.id}`, { method: "DELETE" });
      setMembers((current) => current.filter((member) => member.id !== removeMemberTarget.id));
      toast.success("Member removed");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  if (workspaceLoading && !user) return <PageSkeleton />;

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="page-container space-y-6">
      <PageHeader title="Settings" description="Manage your profile, workspace, members, appearance and system connection." />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <div className="overflow-x-auto pb-1">
          <TabsList className="h-auto w-max justify-start p-1">
            {TABS.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value} className="gap-1.5 px-3 py-2 text-xs sm:text-sm">
                <tab.icon className="size-3.5" />
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        {/* ------------------------------- Profile ------------------------------- */}
        <TabsContent value="profile" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Account details</CardTitle>
              <CardDescription className="text-xs">Your name and sign-in email. Changes apply immediately.</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={saveProfile} className="grid max-w-xl gap-4">
                {profileError && <Notice tone="error">{profileError}</Notice>}
                <div className="flex items-center gap-3 rounded-xl border border-border bg-secondary/25 p-3">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-semibold text-primary">
                    {getInitials(fullName || user?.full_name || "") || "U"}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{user?.full_name}</p>
                    <p className="truncate text-xs text-muted-foreground">{user?.email}</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground/80">Member since {formatDate(user?.created_at)}</p>
                  </div>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="profile-name">Full name</Label>
                  <Input id="profile-name" value={fullName} onChange={(event) => setFullName(event.target.value)} maxLength={120} autoComplete="name" required />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="profile-email">Email address</Label>
                  <Input id="profile-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required />
                  <p className="text-[11px] text-muted-foreground">This email is used to sign in and to be added to other workspaces.</p>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" disabled={profileSaving || !fullName.trim() || !email.trim()}>
                    {profileSaving ? "Saving…" : "Save profile"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <KeyRound className="size-4 text-primary" /> Change password
              </CardTitle>
              <CardDescription className="text-xs">Changing your password signs out all sessions, including this one. Use at least 8 characters.</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={savePassword} className="grid max-w-xl gap-4">
                {passwordError && <Notice tone="error">{passwordError}</Notice>}
                <div className="grid gap-2">
                  <Label htmlFor="current-password">Current password</Label>
                  <Input id="current-password" type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" maxLength={72} required />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label htmlFor="new-password">New password</Label>
                    <Input id="new-password" type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" minLength={8} maxLength={72} required />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="confirm-password">Confirm new password</Label>
                    <Input id="confirm-password" type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" minLength={8} maxLength={72} required />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" variant="outline" disabled={passwordSaving || !currentPassword || !newPassword || !confirmPassword}>
                    {passwordSaving ? "Updating…" : "Change password"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ------------------------------ Workspace ------------------------------ */}
        <TabsContent value="workspace" className="space-y-4">
          {!currentWorkspace ? (
            <EmptyState icon={Building2} title="No workspace selected" description="Create or select a workspace from the sidebar to manage workspace settings." />
          ) : (
            <>
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Workspace details</CardTitle>
                  <CardDescription className="text-xs">
                    {canManage
                      ? "Rename this workspace or update its description. These details are visible to all members."
                      : "Only workspace owners and admins can change these details."}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={saveWorkspace} className="grid max-w-xl gap-4">
                    {wsError && <Notice tone="error">{wsError}</Notice>}
                    {!canManage && <Notice tone="warning">You are a member of this workspace and have read-only access to its settings.</Notice>}
                    <div className="grid gap-2">
                      <Label htmlFor="ws-settings-name">Workspace name</Label>
                      <Input id="ws-settings-name" value={wsName} onChange={(event) => setWsName(event.target.value)} maxLength={120} disabled={!canManage} required />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="ws-settings-description">Description</Label>
                      <Textarea id="ws-settings-description" value={wsDescription} onChange={(event) => setWsDescription(event.target.value)} maxLength={1000} disabled={!canManage} placeholder="What knowledge lives in this workspace?" />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-[11px] text-muted-foreground">
                      <span>
                        Your role: <RoleBadge role={currentWorkspace.role} /> · {currentWorkspace.knowledge_base_count} knowledge base{currentWorkspace.knowledge_base_count === 1 ? "" : "s"} · {currentWorkspace.document_count} document{currentWorkspace.document_count === 1 ? "" : "s"}
                      </span>
                      {canManage && (
                        <Button type="submit" disabled={wsSaving || !wsName.trim()}>
                          {wsSaving ? "Saving…" : "Save workspace"}
                        </Button>
                      )}
                    </div>
                  </form>
                </CardContent>
              </Card>

              {isOwner && (
                <Card className="border-destructive/30">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-sm text-destructive">
                      <Trash2 className="size-4" /> Danger zone
                    </CardTitle>
                    <CardDescription className="text-xs">Deleting a workspace permanently removes its knowledge bases, uploaded files, vector index, documents, conversations, analytics and evaluations.</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs text-muted-foreground">
                      You are deleting <span className="font-medium text-foreground">{currentWorkspace.name}</span>. This cannot be undone.
                    </p>
                    <Button variant="destructive" size="sm" onClick={() => setDeleteWorkspaceOpen(true)} className="shrink-0">
                      <Trash2 className="size-3.5" /> Delete workspace
                    </Button>
                  </CardContent>
                </Card>
              )}
            </>
          )}
        </TabsContent>

        {/* ------------------------------- Members ------------------------------- */}
        <TabsContent value="members" className="space-y-4">
          {!currentWorkspace ? (
            <EmptyState icon={Users} title="No workspace selected" description="Select a workspace from the sidebar to see its members." />
          ) : (
            <>
              <Card>
                <CardHeader className="flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <Users className="size-4 text-primary" /> Workspace members
                    </CardTitle>
                    <CardDescription className="text-xs">People with access to {currentWorkspace.name}. Members can use chat, search, documents and analytics in this workspace.</CardDescription>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => void loadMembers()} disabled={membersLoading}>
                    {membersLoading ? "Loading…" : "Refresh"}
                  </Button>
                </CardHeader>
                <CardContent>
                  {membersError ? (
                    <ErrorState message={membersError} onRetry={() => void loadMembers()} />
                  ) : membersLoading && members.length === 0 ? (
                    <div className="space-y-2">
                      {[0, 1, 2].map((item) => (
                        <div key={item} className="h-14 animate-pulse rounded-lg bg-secondary/50" />
                      ))}
                    </div>
                  ) : members.length === 0 ? (
                    <p className="py-6 text-center text-xs text-muted-foreground">No members were found for this workspace.</p>
                  ) : (
                    <div className="divide-y divide-border rounded-xl border border-border">
                      {members.map((member) => (
                        <div key={member.id} className="flex items-center gap-3 px-4 py-3">
                          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/12 text-xs font-semibold text-primary">
                            {getInitials(member.full_name || member.email || "U") || "U"}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-2 truncate text-sm font-medium">
                              {member.full_name || member.email || "User"}
                              {member.user_id === user?.id && <Badge variant="secondary" className="text-[10px]">You</Badge>}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">{member.email}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <RoleBadge role={member.role} />
                            <span className="hidden text-[11px] text-muted-foreground md:inline">Joined {formatDate(member.created_at)}</span>
                            {canManage && member.user_id !== currentWorkspace.owner_id && (
                              <Button variant="ghost" size="icon-sm" onClick={() => setRemoveMemberTarget(member)} aria-label={`Remove ${member.email ?? "member"}`} title="Remove member" className="text-muted-foreground hover:text-destructive">
                                <Trash2 className="size-3.5" />
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Add a member</CardTitle>
                  <CardDescription className="text-xs">
                    {canManage
                      ? "Add an existing NexusRAG user to this workspace by their account email. Ask them to register first if they do not have an account."
                      : "Only workspace owners and admins can add or remove members."}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {canManage ? (
                    <form onSubmit={addMember} className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_150px_auto] sm:items-end">
                      <div className="grid gap-2">
                        <Label htmlFor="member-email">User email</Label>
                        <Input id="member-email" type="email" value={memberEmail} onChange={(event) => setMemberEmail(event.target.value)} placeholder="colleague@company.com" autoComplete="off" required />
                      </div>
                      <div className="grid gap-2">
                        <Label htmlFor="member-role">Role</Label>
                        <Select value={memberRole} onValueChange={setMemberRole}>
                          <SelectTrigger id="member-role">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="member">Member</SelectItem>
                            <SelectItem value="admin">Admin</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <Button type="submit" disabled={memberSaving || !memberEmail.trim()}>
                        <Plus className="size-4" /> {memberSaving ? "Adding…" : "Add member"}
                      </Button>
                      {memberFormError && <div className="sm:col-span-3"><Notice tone="error">{memberFormError}</Notice></div>}
                    </form>
                  ) : (
                    <Notice tone="info">You do not have permission to manage members in this workspace.</Notice>
                  )}
                  <div className="mt-4 grid gap-2 rounded-xl border border-border bg-secondary/20 p-3 text-[11px] leading-relaxed text-muted-foreground sm:grid-cols-3">
                    <p><span className="font-medium text-foreground/80">Member</span> — use knowledge bases, upload documents, chat and search.</p>
                    <p><span className="font-medium text-foreground/80">Admin</span> — also manage workspaces, knowledge bases, documents and members.</p>
                    <p><span className="font-medium text-foreground/80">Owner</span> — full control, including deleting the workspace.</p>
                  </div>
                </CardContent>
              </Card>
            </>
          )}
        </TabsContent>

        {/* ------------------------------ Appearance ----------------------------- */}
        <TabsContent value="appearance" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Palette className="size-4 text-primary" /> Theme
              </CardTitle>
              <CardDescription className="text-xs">Choose how NexusRAG looks in this browser. The preference is saved on this device.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid max-w-xl gap-3 sm:grid-cols-2">
                {(
                  [
                    { value: "light", label: "Light", description: "Warm paper background with ink text and terracotta accents", swatch: "bg-[#f3efe8]" },
                    { value: "dark", label: "Dark", description: "Warm charcoal surfaces with the same restrained palette", swatch: "bg-[#1a1816]" },
                  ] as const
                ).map((option) => {
                  const selected = mounted && theme === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setTheme(option.value)}
                      aria-pressed={selected}
                      className={cn(
                        "flex items-start gap-3 rounded-xl border p-4 text-left transition-colors",
                        selected ? "border-primary/50 bg-primary/8 ring-1 ring-primary/30" : "border-border hover:bg-secondary/40",
                      )}
                    >
                      <span className={cn("mt-0.5 size-8 shrink-0 rounded-lg border border-border", option.swatch)} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2 text-sm font-medium">
                          {option.label}
                          {selected && <Check className="size-4 text-primary" />}
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">{option.description}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* -------------------------------- System ------------------------------- */}
        <TabsContent value="system" className="space-y-4">
          <Card>
            <CardHeader className="flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Server className="size-4 text-primary" /> Backend health
                </CardTitle>
                <CardDescription className="text-xs">Live status reported by the NexusRAG API at {API_BASE_URL}/health. API keys and secrets are never sent to the browser.</CardDescription>
              </div>
              <Button variant="outline" size="sm" onClick={() => void loadHealth()} disabled={healthLoading}>
                {healthLoading ? "Checking…" : "Check again"}
              </Button>
            </CardHeader>
            <CardContent>
              {healthError ? (
                <ErrorState message={healthError} onRetry={() => void loadHealth()} />
              ) : !health ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  {[0, 1, 2, 3].map((item) => (
                    <div key={item} className="h-14 animate-pulse rounded-lg bg-secondary/50" />
                  ))}
                </div>
              ) : (
                <>
                  <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
                    <span className={cn("size-2 rounded-full", health.status === "ok" ? "bg-emerald-500" : "bg-amber-500")} />
                    <span className="font-medium capitalize">{health.status}</span>
                    <span className="text-muted-foreground">· environment: {health.environment}</span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {[
                      { label: "Database", value: health.database, ok: health.database === "ok", hint: "Persistence for workspaces, documents, chats and evaluations" },
                      { label: "LLM provider", value: `${health.llm_provider}${health.llm_configured ? " · configured" : " · not configured"}`, ok: health.llm_configured, hint: health.llm_configured ? "Grounded answers can be generated" : "Set GROQ_API_KEY on the backend to enable chat" },
                      { label: "Cross-encoder reranking", value: health.rerank_enabled ? "Enabled" : "Disabled", ok: health.rerank_enabled, hint: "Optional second-stage reranking of retrieved passages" },
                      { label: "Redis cache", value: health.redis_enabled ? "Enabled" : "Disabled", ok: health.redis_enabled, hint: "Optional caching for analytics responses" },
                      { label: "Celery workers", value: health.celery_enabled ? "Enabled" : "Background tasks", ok: health.celery_enabled, hint: health.celery_enabled ? "Ingestion and evaluations run in Celery" : "Ingestion and evaluations run as in-process background tasks" },
                    ].map((item) => (
                      <div key={item.label} className="flex items-start gap-3 rounded-xl border border-border bg-secondary/20 p-3.5">
                        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", item.ok ? "bg-emerald-500" : "bg-slate-400")} />
                        <div className="min-w-0">
                          <p className="text-[11px] font-medium text-muted-foreground">{item.label}</p>
                          <p className="mt-0.5 text-sm font-medium capitalize">{item.value}</p>
                          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{item.hint}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <ShieldCheck className="size-4 text-primary" /> Workspace summary
              </CardTitle>
              <CardDescription className="text-xs">Client-side view of the workspaces available to your account.</CardDescription>
            </CardHeader>
            <CardContent>
              {workspaces.length === 0 ? (
                <p className="text-xs text-muted-foreground">No workspaces are available to this account.</p>
              ) : (
                <div className="divide-y divide-border rounded-xl border border-border">
                  {workspaces.map((workspace) => (
                    <div key={workspace.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-xs">
                      <span className="min-w-0 flex-1 truncate font-medium">{workspace.name}</span>
                      {workspace.id === currentWorkspace?.id && <Badge variant="secondary" className="text-[10px]">Current</Badge>}
                      <RoleBadge role={workspace.role} />
                      <span className="text-muted-foreground">{workspace.knowledge_base_count} KB · {workspace.document_count} docs</span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={deleteWorkspaceOpen}
        onOpenChange={setDeleteWorkspaceOpen}
        title="Delete this workspace?"
        description={
          currentWorkspace
            ? `"${currentWorkspace.name}" and all of its knowledge bases, files, vector collections, conversations, analytics and evaluation results will be permanently deleted. This cannot be undone.`
            : ""
        }
        confirmLabel="Delete workspace permanently"
        onConfirm={deleteWorkspace}
      />
      <ConfirmDialog
        open={removeMemberTarget !== null}
        onOpenChange={(open) => !open && setRemoveMemberTarget(null)}
        title="Remove workspace member?"
        description={removeMemberTarget ? `${removeMemberTarget.full_name || removeMemberTarget.email} will lose access to this workspace immediately.` : ""}
        confirmLabel="Remove member"
        onConfirm={removeMember}
      />
    </motion.div>
  );
}

function newTextLengthExceeded(value: string): boolean {
  return new TextEncoder().encode(value).length > 72;
}
