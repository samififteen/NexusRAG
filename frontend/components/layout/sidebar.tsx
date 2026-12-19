"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  FileText,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input, Label, Textarea } from "@/components/ui/input";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "@/lib/theme-context";
import { cn, errorMessage, getInitials } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace-context";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard, section: "Workspace" },
  { href: "/knowledge-bases", label: "Knowledge Bases", icon: Database, section: "Workspace" },
  { href: "/documents", label: "Documents", icon: FileText, section: "Workspace" },
  { href: "/chat", label: "AI Chat", icon: MessageSquare, section: "Workspace" },
  { href: "/search", label: "Search", icon: Search, section: "Workspace" },
  { href: "/analytics", label: "Analytics", icon: BarChart3, section: "Intelligence" },
  { href: "/evaluation", label: "Evaluation", icon: FlaskConical, section: "Intelligence" },
  { href: "/settings", label: "Settings", icon: Settings, section: "Intelligence" },
];

function isActive(pathname: string, href: string): boolean {
  if (href === "/dashboard") return pathname === "/dashboard";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function WorkspaceSwitcher({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const { workspaces, currentWorkspace, selectWorkspace } = useWorkspace();
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const { createWorkspace } = useWorkspace();

  const onSelect = (id: string) => {
    selectWorkspace(id);
    onNavigate?.();
    router.push("/dashboard");
  };

  const onCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const workspace = await createWorkspace(name.trim(), description.trim() || undefined);
      toast.success(`Workspace "${workspace.name}" created`);
      setDialogOpen(false);
      setName("");
      setDescription("");
      onNavigate?.();
      router.push("/dashboard");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className={cn(
              "flex w-full items-center gap-2 rounded-md border border-sidebar-border bg-white/[0.035] px-2.5 py-2 text-left transition-colors hover:bg-white/[0.075] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25",
              collapsed && "justify-center px-0",
            )}
            title={currentWorkspace?.name ?? "Select workspace"}
          >
            <span className="flex size-6 shrink-0 items-center justify-center rounded-[5px] bg-primary/20 text-[10px] font-semibold text-sidebar-foreground">
              {currentWorkspace ? getInitials(currentWorkspace.name) || "W" : "W"}
            </span>
            {!collapsed && (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium leading-4 text-sidebar-foreground">{currentWorkspace?.name ?? "No workspace"}</span>
                <span className="block truncate text-[10px] capitalize leading-3.5 text-sidebar-muted">
                  {currentWorkspace?.role ?? "workspace"} workspace
                </span>
              </span>
            )}
            {!collapsed && <Building2 className="size-3.5 shrink-0 text-sidebar-muted" />}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" className="w-64">
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {workspaces.map((workspace) => (
            <DropdownMenuItem key={workspace.id} onSelect={() => onSelect(workspace.id)} className="justify-between">
              <span className="flex min-w-0 items-center gap-2">
                <Building2 className="size-4 text-muted-foreground" />
                <span className="truncate">{workspace.name}</span>
              </span>
              {workspace.id === currentWorkspace?.id && <Check className="size-4 text-primary" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setDialogOpen(true)}>
            <Plus className="size-4" /> New workspace
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <form onSubmit={onCreate} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Create workspace</DialogTitle>
              <DialogDescription>
                Workspaces keep knowledge bases, documents and analytics separate for a team or project.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="ws-name">Workspace name</Label>
              <Input
                id="ws-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Legal Operations"
                maxLength={120}
                autoFocus
                required
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="ws-description">Description (optional)</Label>
              <Textarea
                id="ws-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What knowledge lives here?"
                maxLength={1000}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !name.trim()}>
                {saving ? "Creating…" : "Create workspace"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

function SidebarBody({
  collapsed = false,
  onToggleCollapse,
  onNavigate,
}: {
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();
  const { theme, mounted, toggleTheme } = useTheme();

  const onLogout = async () => {
    await logout();
    router.replace("/login");
  };

  const sections = Array.from(new Set(NAV_ITEMS.map((item) => item.section)));

  return (
    <div className="flex h-full flex-col">
      <div className={cn("flex h-16 shrink-0 items-center border-b border-sidebar-border px-4", collapsed && "justify-center px-2")}>
        <Link href="/dashboard" onClick={onNavigate} aria-label="NexusRAG home" className="text-sidebar-foreground [&_span.text-muted-foreground]:text-sidebar-muted">
          <Logo collapsed={collapsed} />
        </Link>
      </div>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5" aria-label="Main navigation">
        {sections.map((section) => (
          <div key={section}>
            {!collapsed && (
              <p className="mb-2 px-2.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-sidebar-muted">
                {section}
              </p>
            )}
            <div className="space-y-0.5">
              {NAV_ITEMS.filter((item) => item.section === section).map((item) => {
                const Icon = item.icon;
                const active = isActive(pathname, item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={onNavigate}
                    title={collapsed ? item.label : undefined}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "group relative flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-medium transition-colors",
                      active
                        ? "bg-white/[0.08] text-sidebar-foreground"
                        : "text-sidebar-muted hover:bg-white/[0.05] hover:text-sidebar-foreground",
                      collapsed && "justify-center px-0",
                    )}
                  >
                    {active && <span className="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-r bg-primary" />}
                    <Icon className={cn("size-[17px] shrink-0", active ? "text-primary" : "text-sidebar-muted group-hover:text-sidebar-foreground")} />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="shrink-0 space-y-2 border-t border-sidebar-border p-3">
        <WorkspaceSwitcher collapsed={collapsed} onNavigate={onNavigate} />
        <div className={cn("flex items-center gap-1.5", collapsed && "flex-col")}>
          {user && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25",
                    collapsed && "flex-none justify-center",
                  )}
                  title={collapsed ? user.full_name : undefined}
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-white/10 font-display text-xs text-sidebar-foreground">
                    {getInitials(user.full_name) || "U"}
                  </span>
                  {!collapsed && (
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium leading-4 text-sidebar-foreground">{user.full_name}</span>
                      <span className="block truncate text-[10px] leading-3.5 text-sidebar-muted">{user.email}</span>
                    </span>
                  )}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="top" className="w-56">
                <DropdownMenuLabel className="font-normal">
                  <span className="block text-xs font-medium text-foreground">{user.full_name}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{user.email}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/settings" onClick={onNavigate}>
                    <Settings className="size-4" /> Settings
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void onLogout()} className="text-destructive focus:text-destructive">
                  <LogOut className="size-4" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <button
            type="button"
            onClick={toggleTheme}
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-sidebar-muted transition-colors hover:bg-white/[0.07] hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25"
            title={mounted && theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            aria-label="Toggle color theme"
          >
            {mounted && theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="hidden size-8 shrink-0 items-center justify-center rounded-md text-sidebar-muted transition-colors hover:bg-white/[0.07] hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/25 md:flex"
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {collapsed ? <ChevronRight className="size-4" /> : <ChevronLeft className="size-4" />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function Sidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}: {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  return (
    <>
      <aside
        className={cn(
          "hidden h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 md:flex",
          collapsed ? "w-[68px]" : "w-[248px]",
        )}
      >
        <SidebarBody collapsed={collapsed} onToggleCollapse={onToggleCollapse} />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button
            type="button"
            className="absolute inset-0 bg-black/60"
            onClick={onCloseMobile}
            aria-label="Close navigation"
          />
          <aside className="absolute inset-y-0 left-0 flex w-[272px] flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground shadow-2xl">
            <button
              type="button"
              onClick={onCloseMobile}
              className="absolute right-3 top-4 z-10 rounded-md p-1 text-sidebar-muted hover:bg-white/[0.07] hover:text-sidebar-foreground"
              aria-label="Close navigation"
            >
              <X className="size-4" />
            </button>
            <SidebarBody onNavigate={onCloseMobile} />
          </aside>
        </div>
      )}
    </>
  );
}
