"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell, ChevronDown, ChevronRight, Home, LogOut, Menu, Search, Settings, User as UserIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/controls";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { formatRelative, getInitials } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace-context";
import type { ActivityItem, DashboardOverview } from "@/types";

const LABELS: Record<string, string> = {
  dashboard: "Overview",
  "knowledge-bases": "Knowledge Bases",
  documents: "Documents",
  chat: "AI Chat",
  search: "Search",
  analytics: "Analytics",
  evaluation: "Evaluation",
  settings: "Settings",
};

function breadcrumbsFor(pathname: string): Array<{ label: string; href?: string }> {
  const parts = pathname.split("/").filter(Boolean);
  if (!parts.length) return [{ label: "Overview" }];
  const crumbs: Array<{ label: string; href?: string }> = [];
  if (parts[0] === "knowledge-bases" && parts.length > 1) {
    crumbs.push({ label: "Knowledge Bases", href: "/knowledge-bases" });
    crumbs.push({ label: "Knowledge base" });
  } else if (parts[0] === "chat" && parts.length > 1) {
    crumbs.push({ label: "AI Chat", href: "/chat" });
    crumbs.push({ label: "Conversation" });
  } else {
    crumbs.push({ label: LABELS[parts[0]] ?? parts[0] });
  }
  return crumbs;
}

function ActivityIcon({ type }: { type: string }) {
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-card text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
      {type === "knowledge_base" ? "KB" : type === "document" ? "Doc" : "Q"}
    </span>
  );
}

export function Topbar({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const [query, setQuery] = useState("");
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [activity, setActivity] = useState<ActivityItem[] | null>(null);
  const [activityError, setActivityError] = useState(false);
  const crumbs = breadcrumbsFor(pathname);

  useEffect(() => {
    if (!notificationsOpen || !currentWorkspace) return;
    let cancelled = false;
    setActivityError(false);
    apiFetch<DashboardOverview>(`/analytics/overview?workspace_id=${currentWorkspace.id}&days=14`)
      .then((data) => {
        if (!cancelled) setActivity(data.recent_activity);
      })
      .catch(() => {
        if (!cancelled) setActivityError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [notificationsOpen, currentWorkspace]);

  const onSearch = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      router.push("/search");
      return;
    }
    router.push(`/search?q=${encodeURIComponent(trimmed)}`);
  };

  const onLogout = async () => {
    await logout();
    router.replace("/login");
  };

  return (
    <header className="z-30 flex h-16 shrink-0 items-center gap-3 border-b border-border bg-background px-4 sm:px-6">
      <Button variant="ghost" size="icon" className="md:hidden" onClick={onOpenMobileNav} aria-label="Open navigation">
        <Menu className="size-5" />
      </Button>

      <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
        <Link
          href="/dashboard"
          className="hidden items-center gap-1.5 rounded-md px-1.5 py-1 text-muted-foreground transition-colors hover:text-foreground sm:flex"
        >
          <Home className="size-3.5" />
          <span className="hidden lg:inline">Home</span>
        </Link>
        {crumbs.map((crumb, index) => (
          <span key={`${crumb.label}-${index}`} className="flex min-w-0 items-center gap-1.5">
            <ChevronRight className="hidden size-3.5 shrink-0 text-muted-foreground/50 sm:block" />
            {crumb.href ? (
              <Link href={crumb.href} className="truncate rounded-md px-1 py-1 text-muted-foreground hover:text-foreground">
                {crumb.label}
              </Link>
            ) : (
              <span className="truncate px-1 py-1 font-medium text-foreground">{crumb.label}</span>
            )}
          </span>
        ))}
      </nav>

      <form onSubmit={onSearch} className="relative hidden w-56 items-center md:flex lg:w-72" role="search">
        <Search className="pointer-events-none absolute left-3 size-3.5 text-muted-foreground" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search your knowledge…"
          aria-label="Search your knowledge"
          className="h-9 w-full rounded-md border border-input bg-card/70 pl-9 pr-3 text-[13px] text-foreground transition-colors placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
      </form>

      <Popover open={notificationsOpen} onOpenChange={setNotificationsOpen}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Notifications" className="relative text-muted-foreground hover:text-foreground">
            <Bell className="size-[18px]" />
            {activity && activity.length > 0 && (
              <span className="absolute right-2 top-2 size-1.5 rounded-full bg-primary ring-2 ring-background" />
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[340px] p-0">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div>
              <p className="text-[13px] font-semibold">Notifications</p>
              <p className="text-[11px] text-muted-foreground">Recent activity in this workspace</p>
            </div>
          </div>
          <div className="max-h-80 overflow-y-auto p-2">
            {activityError ? (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">Could not load recent activity.</p>
            ) : activity === null ? (
              <div className="space-y-3 p-2">
                {[0, 1, 2].map((item) => (
                  <div key={item} className="flex animate-pulse gap-2.5">
                    <div className="size-7 rounded-md bg-muted" />
                    <div className="flex-1 space-y-1.5">
                      <div className="h-3 w-3/4 rounded bg-muted" />
                      <div className="h-2.5 w-1/3 rounded bg-muted" />
                    </div>
                  </div>
                ))}
              </div>
            ) : activity.length === 0 ? (
              <p className="px-2 py-8 text-center text-xs text-muted-foreground">
                No activity yet. Create a knowledge base or upload a document to get started.
              </p>
            ) : (
              activity.map((item) => (
                <div key={item.id} className="flex gap-2.5 rounded-lg px-2 py-2.5 hover:bg-secondary/60">
                  <ActivityIcon type={item.type} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">{item.title}</p>
                    {item.description && <p className="truncate text-[11px] text-muted-foreground">{item.description}</p>}
                    <p className="mt-0.5 text-[10px] text-muted-foreground/80">{formatRelative(item.created_at)}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </PopoverContent>
      </Popover>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className="flex items-center gap-2 rounded-md py-1 pl-1 pr-1.5 transition-colors hover:bg-secondary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
            <span className="flex size-8 items-center justify-center rounded-full border border-border bg-card font-display text-[13px] text-foreground">
              {user ? getInitials(user.full_name) || <UserIcon className="size-4" /> : "U"}
            </span>
            <span className="hidden text-left lg:block">
              <span className="block max-w-[120px] truncate text-xs font-medium leading-4">{user?.full_name}</span>
              <span className="block max-w-[120px] truncate text-[10px] leading-3.5 text-muted-foreground">
                {currentWorkspace?.name ?? "Workspace"}
              </span>
            </span>
            <ChevronDown className="hidden size-3.5 text-muted-foreground lg:block" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel className="font-normal">
            <span className="block truncate text-xs font-medium text-foreground">{user?.full_name}</span>
            <span className="block truncate text-[11px] text-muted-foreground">{user?.email}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href="/settings">
              <Settings className="size-4" /> Settings
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/settings">
              <UserIcon className="size-4" /> Profile
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void onLogout()} className="text-destructive focus:text-destructive">
            <LogOut className="size-4" /> Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
