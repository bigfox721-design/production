import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { ExportButtons } from "@/components/ExportButtons";
import { BranchSelector } from "@/components/BranchSelector";
import { NotificationBell } from "@/components/NotificationBell";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { useProducts, useEntries } from "@/hooks/useProduction";
import { useProductionUpdates } from "@/hooks/useProductionUpdates";
import { useQualityDashboard } from "@/hooks/useQualityChecks";
import { useBranch } from "@/hooks/useBranch";
import { useAuth } from "@/hooks/useAuth";
import { useProfile } from "@/hooks/useProfile";
import { supabase } from "@/integrations/supabase/client";
import { todayISO, localISO, fmtNum, fmtTime12, pct } from "@/lib/format";
import type { Product, ProductionEntry } from "@/lib/types";
import { Link } from "@/lib/router-shim";
import { cn } from "@/lib/utils";
import { ChartSwitcher } from "@/components/ChartSwitcher";
import { ProductCard } from "@/components/ProductCard";
import { StatusBadge } from "@/components/StatusBadge";
import {
  Target,
  CheckCircle2,
  Loader2,
  Users,
  Search,
  ShieldAlert,
  Clock,
  XCircle,
  AlertTriangle,
  Package,
  Factory,
  ShoppingCart,
  Receipt,
  Truck,
  ClipboardCheck,
  ClipboardList,
  RotateCcw,
  Ban,
  Plug,
  ArrowRight,
  Zap,
  Warehouse,
  FileText,
} from "lucide-react";
import { toast } from "sonner";

type SubProductRow = {
  id: string;
  product_id: string;
  name: string;
  code: string | null;
  created_at: string;
};

type Severity = "critical" | "warning" | "info";

type ManagerException = {
  id: string;
  branch_id: string;
  exception_type: string;
  module: string;
  product_id?: string | null;
  product_name?: string | null;
  product_display_name?: string | null;
  quantity?: number | null;
  reason: string;
  requested_by_name?: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled";
  reviewed_by_name?: string | null;
  review_reason?: string | null;
  created_at: string;
  reviewed_at?: string | null;
};

type AttentionItem = {
  icon: LucideIcon;
  severity: Severity;
  title: string;
  text: string;
  link?: string;
  anchor?: string;
  badge?: string;
};

const QUICK_ACTIONS: Array<{ to: string; label: string; icon: LucideIcon }> = [
  { to: "/monthly-target", label: "Set Production Target", icon: Target },
  { to: "/production-order", label: "Production Orders", icon: Factory },
  { to: "/purchase-requests", label: "Review Purchase Requests", icon: ShoppingCart },
  { to: "/quality-status", label: "Review Quality", icon: ClipboardCheck },
  { to: "/inventory", label: "View Inventory", icon: Warehouse },
  { to: "/customer-requirements", label: "Customer Orders", icon: ClipboardList },
];

export default function ManagerDashboard() {
  const { branchId } = useBranch();
  const { user } = useAuth();
  const { data: profile } = useProfile();
  const qc = useQueryClient();
  const { data: products = [], isLoading: pl } = useProducts();
  const { data: subProducts = [] } = useQuery({
    queryKey: ["sub_products"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("sub_products")
        .select("*")
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data as SubProductRow[];
    },
  });
  const from = new Date();
  from.setDate(from.getDate() - 30);
  const entriesQuery = useEntries({
    from: localISO(from),
    to: todayISO(),
  });
  const entries = useMemo(() => entriesQuery.data ?? [], [entriesQuery.data]);
  const el = entriesQuery.isLoading;
  const today = todayISO();
  const todayEntries = useMemo(
    () => entries.filter((e) => e.entry_date === today),
    [entries, today],
  );

  // Real "last updated" from the entries query + a light ticker for the LIVE chip.
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const i = setInterval(() => setTick(Date.now()), 10_000);
    return () => clearInterval(i);
  }, []);
  const updatedLabel = useMemo(() => {
    const at = entriesQuery.dataUpdatedAt;
    if (!at) return "—";
    const s = Math.max(0, Math.round((tick - at) / 1000));
    return s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`;
  }, [entriesQuery.dataUpdatedAt, tick]);

  const [search, setSearch] = useState("");
  const [reviewDialog, setReviewDialog] = useState<ManagerException | null>(null);
  const [reviewReason, setReviewReason] = useState("");
  const [reviewDecision, setReviewDecision] = useState<"approved" | "rejected">("approved");
  const [detail, setDetail] = useState<{ product: Product; entry?: ProductionEntry } | null>(null);

  // Today's timestamped production timeline (real production_updates rows)
  const updatesQuery = useProductionUpdates(today);
  const todayUpdates = useMemo(() => updatesQuery.data ?? [], [updatesQuery.data]);
  const timelineNodes = useMemo(() => {
    let total = 0;
    return todayUpdates.map((u) => {
      total += u.quantity;
      return { id: u.id, time: u.update_time, delta: u.quantity, total };
    });
  }, [todayUpdates]);

  // Quality pass rate via the existing quality dashboard hook (branch-scoped)
  const { data: qcDash } = useQualityDashboard();

  // Manager exceptions query
  const { data: exceptions = [], isLoading: exceptionsLoading } = useQuery({
    queryKey: ["manager_exceptions", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("manager_exceptions")
        .select("*")
        .eq("branch_id", branchId!)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as ManagerException[];
    },
  });

  // Workflow stats from view
  const { data: ws, isLoading: wsLoading } = useQuery({
    queryKey: ["workflow_stats", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("workflow_stats_view")
        .select("*")
        .eq("branch_id", branchId!)
        .single();
      if (error) throw error;
      return data;
    },
  });

  // Material shortages
  const { data: materialShortages = [] } = useQuery({
    queryKey: ["material_shortages", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("raw_material_stock")
        .select("*, raw_materials!inner(name, unit)")
        .eq("branch_id", branchId!)
        .lte(
          "quantity",
          (await (supabase as any).from("raw_materials").select("reorder_level")).data?.[0]
            ?.reorder_level ?? 0,
        );
      if (error) return [];
      return data ?? [];
    },
  });

  // Pending POs needing receipt
  const { data: pendingReceipts = [] } = useQuery({
    queryKey: ["pending_receipts", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("purchase_orders")
        .select("*, suppliers!inner(name), raw_materials!inner(name, unit)")
        .eq("branch_id", branchId!)
        .in("status", ["confirmed", "partially_received"]);
      if (error) throw error;
      return data ?? [];
    },
  });

  // Zoho sync failures
  const { data: zohoFailed = [] } = useQuery({
    queryKey: ["zoho_failed", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("zoho_sync_queue")
        .select("*, sales_entries(invoice_number, customer_name)")
        .eq("branch_id", branchId!)
        .eq("status", "failed");
      if (error) return [];
      return data ?? [];
    },
  });

  // Exception stats
  const exceptionStats = useMemo(() => {
    const pending = exceptions.filter((e) => e.status === "pending");
    const approved = exceptions.filter((e) => e.status === "approved");
    const rejected = exceptions.filter((e) => e.status === "rejected");
    const qa = pending.filter((e) => e.module === "quality");
    const production = pending.filter((e) => e.module === "production");
    const purchase = pending.filter((e) => e.module === "purchase");
    const accounts = pending.filter((e) => e.module === "accounts");
    return {
      pending: pending.length,
      approved: approved.length,
      rejected: rejected.length,
      qa: qa.length,
      production: production.length,
      purchase: purchase.length,
      accounts: accounts.length,
    };
  }, [exceptions]);

  // Review exception mutation
  const reviewMutation = useMutation({
    mutationFn: async ({
      exceptionId,
      status,
      reason,
    }: {
      exceptionId: string;
      status: string;
      reason: string;
    }) => {
      const { data, error } = await (supabase as any).rpc("review_manager_exception", {
        p_exception_id: exceptionId,
        p_status: status,
        p_reason: reason,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      toast.success("Exception reviewed successfully");
      qc.invalidateQueries({ queryKey: ["manager_exceptions"] });
      qc.invalidateQueries({ queryKey: ["notifications"] });
      setReviewDialog(null);
      setReviewReason("");
    },
    onError: (e: Error) => toast.error(e?.message ?? "Failed to review exception"),
  });

  // Only show products/sub-products that have a target set today
  const productIdsWithTarget = useMemo(
    () => new Set(todayEntries.filter((e) => e.target_qty > 0).map((e) => e.product_id)),
    [todayEntries],
  );

  const renderItems = useMemo(() => {
    const items: Array<{ kind: "header" | "product"; product: Product; isSub?: boolean }> = [];
    const text = search.trim().toLowerCase();
    let filtered = products;
    if (text) {
      filtered = filtered.filter((p) => {
        const pm =
          p.name.toLowerCase().includes(text) || (p.code ?? "").toLowerCase().includes(text);
        const subs = subProducts.filter((s: SubProductRow) => s.product_id === p.id);
        return (
          pm ||
          subs.some(
            (s) =>
              s.name.toLowerCase().includes(text) || (s.code ?? "").toLowerCase().includes(text),
          )
        );
      });
    }
    filtered.forEach((p) => {
      const subs = subProducts.filter((s: SubProductRow) => s.product_id === p.id);
      if (subs.length > 0) {
        const filteredSubs = subs.filter((s) => productIdsWithTarget.has(s.id));
        if (filteredSubs.length === 0) return;
        items.push({ kind: "header", product: p });
        filteredSubs.forEach((s: SubProductRow) =>
          items.push({
            kind: "product",
            product: {
              id: s.id,
              name: s.name,
              unit: p.unit,
              active: true,
              created_at: s.created_at,
              code: s.code,
              parent_id: p.id,
              is_sub: true,
            },
            isSub: true,
          }),
        );
      } else if (productIdsWithTarget.has(p.id)) {
        items.push({ kind: "header", product: p });
        items.push({ kind: "product", product: p, isSub: false });
      }
    });
    return items;
  }, [products, subProducts, search, productIdsWithTarget]);

  const stats = useMemo(() => {
    const t = todayEntries.reduce((s, e) => s + e.target_qty, 0);
    const c = todayEntries.reduce((s, e) => s + e.completed_qty, 0);
    const mp = todayEntries.reduce((s, e) => s + (e.manpower ?? 0), 0);
    const missed = todayEntries.filter(
      (e) => e.target_qty > 0 && e.completed_qty < e.target_qty,
    ).length;
    const targeted = todayEntries.filter((e) => e.target_qty > 0).length;
    return {
      t,
      c,
      mp,
      missed,
      targeted,
      pct: t ? Math.round((c / t) * 100) : 0,
      remaining: Math.max(t - c, 0),
      perWorker: mp > 0 ? Math.round((c / mp) * 10) / 10 : 0,
    };
  }, [todayEntries]);

  // Attention list — derived only from existing application data.
  const actionItems = useMemo<AttentionItem[]>(() => {
    const items: AttentionItem[] = [];
    if (ws?.qa_pending_qty > 0)
      items.push({
        icon: ClipboardCheck,
        severity: "warning",
        title: "QA Pending",
        text: `${ws.qa_pending_qty} units require quality inspection`,
        link: "/quality-checks",
        badge: "QA",
      });
    if (ws?.rework_pending_qty > 0)
      items.push({
        icon: RotateCcw,
        severity: "warning",
        title: "Rework Pending",
        text: `${ws.rework_pending_qty} units pending rework`,
        link: "/production-order",
        badge: "Rework",
      });
    if (ws?.qa_rejected_qty > 0)
      items.push({
        icon: Ban,
        severity: "critical",
        title: "Rejected Units",
        text: `${ws.qa_rejected_qty} rejected units awaiting review`,
        link: "/stock",
        badge: "Rejected",
      });
    if (ws?.rejected_stock_pending > 0)
      items.push({
        icon: AlertTriangle,
        severity: "critical",
        title: "Rejected Stock",
        text: `${ws.rejected_stock_pending} rejected stock pending manager review`,
        link: "/stock",
        badge: "Review",
      });
    if (materialShortages.length > 0)
      items.push({
        icon: Package,
        severity: "warning",
        title: "Material Shortage",
        text: `${materialShortages.length} materials below required quantity`,
        link: "/raw-materials",
        badge: "Stock",
      });
    if (exceptionStats.pending > 0)
      items.push({
        icon: ShieldAlert,
        severity: "warning",
        title: "Manager Approval",
        text: `${exceptionStats.pending} pending manager approvals`,
        anchor: "#approvals",
        badge: "Approve",
      });
    if (ws?.draft_invoices > 0)
      items.push({
        icon: Receipt,
        severity: "info",
        title: "Draft Invoices",
        text: `${ws.draft_invoices} draft invoices awaiting confirmation`,
        link: "/sales",
        badge: "Draft",
      });
    if (ws?.zoho_failed > 0)
      items.push({
        icon: Plug,
        severity: "critical",
        title: "Zoho Sync Failed",
        text: `${ws.zoho_failed} invoices failed Zoho sync`,
        link: "/zoho-integration",
        badge: "Sync",
      });
    if (ws?.production_orders_ready > 0)
      items.push({
        icon: Factory,
        severity: "info",
        title: "Orders Ready",
        text: `${ws.production_orders_ready} production orders ready to start`,
        link: "/production-order",
        badge: "Ready",
      });
    if (pendingReceipts.length > 0)
      items.push({
        icon: Truck,
        severity: "info",
        title: "Awaiting Receipt",
        text: `${pendingReceipts.length} purchase orders awaiting receipt`,
        link: "/goods-receipt",
        badge: "Receipt",
      });
    return items;
  }, [ws, exceptionStats, pendingReceipts, materialShortages]);

  // Production health — only metrics that can be derived from real data.
  const health = useMemo(() => {
    const rows: Array<{ label: string; value: number | null; sub?: string }> = [
      {
        label: "Production",
        value: stats.t > 0 ? Math.min(100, stats.pct) : null,
        sub: stats.t > 0 ? `${fmtNum(stats.c)} of ${fmtNum(stats.t)} units` : "No target set today",
      },
      {
        label: "Products on track",
        value:
          stats.targeted > 0
            ? Math.round(((stats.targeted - stats.missed) / stats.targeted) * 100)
            : null,
        sub:
          stats.targeted > 0
            ? `${stats.targeted - stats.missed} of ${stats.targeted} products meeting target`
            : undefined,
      },
    ];
    const checked = (qcDash?.passed ?? 0) + (qcDash?.rejected ?? 0);
    if (checked > 0) {
      rows.push({
        label: "Quality",
        value: Math.round(((qcDash?.passed ?? 0) / checked) * 100),
        sub: `${fmtNum(qcDash?.passed ?? 0)} passed · ${fmtNum(qcDash?.rejected ?? 0)} rejected`,
      });
    }
    return rows;
  }, [stats, qcDash]);

  const displayName = profile?.display_name || user?.email?.split("@")[0] || "User";
  const initials = displayName.slice(0, 2).toUpperCase();

  if (pl || el)
    return (
      <AppShell>
        <div className="flex justify-center py-20">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </AppShell>
    );

  const productCount = renderItems.filter((i) => i.kind === "product").length;

  return (
    <AppShell>
      {/* ============ HEADER ============ */}
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-3 flex-wrap">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              Production Control
            </p>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-success">
              <span className="h-1.5 w-1.5 rounded-full bg-success animate-pulse" />
              Live
            </span>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              Updated {updatedLabel}
            </span>
          </div>
          <h1 className="font-display text-3xl md:text-4xl font-bold tracking-tight mt-1.5 text-gradient">
            Manager Dashboard
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {new Date().toLocaleDateString(undefined, {
              weekday: "long",
              month: "long",
              day: "numeric",
              year: "numeric",
            })}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <BranchSelector />
          <NotificationBell />
          <ExportButtons
            entries={entries}
            subProducts={subProducts}
            productsById={Object.fromEntries(
              products.map((p) => [p.id, { name: p.name, code: p.code }]),
            )}
          />
          <Link
            to="/profile"
            className="flex items-center gap-2 rounded-lg border border-border/60 px-2.5 py-1.5 text-xs font-medium hover:bg-secondary/50 transition-colors"
            title={displayName}
          >
            {profile?.avatar_url ? (
              <img
                src={profile.avatar_url}
                alt={displayName}
                className="h-5 w-5 rounded-full object-cover ring-1 ring-primary/40"
              />
            ) : (
              <span className="h-5 w-5 rounded-full bg-primary/15 grid place-items-center text-[10px] font-semibold text-primary">
                {initials}
              </span>
            )}
            <span className="hidden sm:inline">{displayName}</span>
          </Link>
        </div>
      </header>

      {/* ============ HERO: TODAY'S PRODUCTION ============ */}
      <Panel className="mb-6 p-5 md:p-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              Today's Production
            </p>
            <p className="mt-2 font-display text-4xl md:text-5xl font-bold tabular-nums leading-none">
              {fmtNum(stats.c)}
              <span className="text-2xl md:text-3xl font-medium text-muted-foreground">
                {" "}
                / {fmtNum(stats.t)}
              </span>
              <span className="ml-2 text-base font-normal text-muted-foreground">units</span>
            </p>
          </div>
          <div className="text-right">
            <p
              className={cn(
                "font-display text-3xl md:text-4xl font-bold tabular-nums leading-none",
                stats.t > 0 &&
                  (stats.pct >= 100
                    ? "text-success"
                    : stats.pct >= 85
                      ? "text-warning"
                      : "text-destructive"),
              )}
            >
              {stats.t > 0 ? `${stats.pct}%` : "—"}
            </p>
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground mt-1">
              Achievement
            </p>
          </div>
        </div>

        <Progress value={Math.min(100, stats.t > 0 ? stats.pct : 0)} className="h-2.5 mt-4" />

        <div className="mt-3 flex items-center gap-x-5 gap-y-1 flex-wrap text-xs text-muted-foreground">
          <span className="tabular-nums">{fmtNum(stats.remaining)} units remaining</span>
          <span className="tabular-nums">
            {stats.missed} of {stats.targeted} products below target
          </span>
          {stats.mp > 0 && (
            <span className="tabular-nums">
              {fmtNum(stats.mp)} workers · {fmtNum(stats.perWorker)} units/worker
            </span>
          )}
        </div>
      </Panel>

      {/* ============ KPI ROW ============ */}
      <div className="mb-6 grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        <KpiTile label="Target" value={stats.t} sub="Today's plan" icon={Target} />
        <KpiTile
          label="Output"
          value={stats.c}
          sub={stats.t > 0 ? `${stats.pct}% of target` : "No target set"}
          icon={CheckCircle2}
          tone={stats.t > 0 && stats.c >= stats.t ? "success" : "default"}
          priority
        />
        <KpiTile
          label="Manpower"
          value={stats.mp}
          sub={stats.mp > 0 ? `${fmtNum(stats.perWorker)} units/worker` : "Not set"}
          icon={Users}
        />
        <KpiTile
          label="QA Pending"
          value={ws?.qa_pending_qty ?? 0}
          sub="Units awaiting inspection"
          icon={ClipboardCheck}
          tone={(ws?.qa_pending_qty ?? 0) > 0 ? "warning" : "default"}
          to="/quality-status"
        />
        <KpiTile
          label="Attention"
          value={actionItems.length}
          sub={actionItems.length > 0 ? "Items need action" : "All clear"}
          icon={ShieldAlert}
          tone={actionItems.length > 0 ? "danger" : "success"}
        />
      </div>

      {/* ============ ATTENTION REQUIRED ============ */}
      <Panel className="mb-6 overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3">
          <div className="flex items-center gap-2">
            <AlertTriangle
              className={cn("h-4 w-4", actionItems.length > 0 ? "text-warning" : "text-success")}
            />
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              Attention Required
            </h2>
          </div>
          {actionItems.length > 0 ? (
            <Badge
              variant="outline"
              className="border-warning/30 bg-warning/10 text-[10px] text-warning"
            >
              {actionItems.length} items
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className="border-success/30 bg-success/10 text-[10px] text-success"
            >
              All clear
            </Badge>
          )}
        </div>
        {actionItems.length === 0 ? (
          <div className="flex items-center gap-3 border-t border-border/50 px-5 py-4">
            <CheckCircle2 className="h-4 w-4 text-success shrink-0" />
            <div>
              <p className="text-sm font-medium">All clear</p>
              <p className="text-xs text-muted-foreground">No immediate action required.</p>
            </div>
          </div>
        ) : (
          <ul className="border-t border-border/50 divide-y divide-border/50">
            {actionItems.map((item, i) => {
              const inner = (
                <div className="flex items-center gap-3 px-5 py-3 transition-colors group">
                  <span
                    className={cn(
                      "h-2 w-2 rounded-full shrink-0",
                      item.severity === "critical"
                        ? "bg-destructive"
                        : item.severity === "warning"
                          ? "bg-warning"
                          : "bg-blue-500",
                    )}
                  />
                  <item.icon
                    className={cn(
                      "h-4 w-4 shrink-0",
                      item.severity === "critical"
                        ? "text-destructive"
                        : item.severity === "warning"
                          ? "text-warning"
                          : "text-blue-400",
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium leading-tight">{item.title}</p>
                    <p className="text-xs text-muted-foreground truncate">{item.text}</p>
                  </div>
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[10px] shrink-0",
                      item.severity === "critical"
                        ? "border-destructive/30 bg-destructive/10 text-destructive"
                        : item.severity === "warning"
                          ? "border-warning/30 bg-warning/10 text-warning"
                          : "border-blue-500/30 bg-blue-500/10 text-blue-400",
                    )}
                  >
                    {item.badge}
                  </Badge>
                  <span className="flex items-center gap-1 text-xs text-primary shrink-0">
                    View
                    <ArrowRight className="h-3.5 w-3.5 opacity-0 group-hover:opacity-100 transition-opacity" />
                  </span>
                </div>
              );
              return (
                <li key={i}>
                  {item.anchor ? (
                    <a href={item.anchor} className="block hover:bg-secondary/40 cursor-pointer">
                      {inner}
                    </a>
                  ) : (
                    <Link to={item.link ?? "#"} className="block hover:bg-secondary/40">
                      {inner}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      {/* ============ OPS STATUS CHIPS (workflow + exception counters) ============ */}
      <div className="mb-6 flex flex-wrap gap-2">
        {(ws?.pending_requirements ?? 0) > 0 && (
          <MiniStat
            label="Customer Requirements"
            value={ws!.pending_requirements}
            icon={ShoppingCart}
            tone="warning"
            to="/customer-requirements"
          />
        )}
        {(ws?.production_required ?? 0) > 0 && (
          <MiniStat
            label="Production Required"
            value={ws!.production_required}
            icon={Factory}
            tone="warning"
            to="/production-order"
          />
        )}
        {(ws?.production_in_progress ?? 0) > 0 && (
          <MiniStat
            label="In Progress"
            value={ws!.production_in_progress}
            icon={Zap}
            tone="warning"
            to="/production-order"
          />
        )}
        {(ws?.qa_pending_qty ?? 0) > 0 && (
          <MiniStat
            label="QA Pending"
            value={ws!.qa_pending_qty}
            icon={ClipboardCheck}
            tone="warning"
            to="/quality-status"
          />
        )}
        {(ws?.rework_pending_qty ?? 0) > 0 && (
          <MiniStat
            label="Rework"
            value={ws!.rework_pending_qty}
            icon={RotateCcw}
            tone="danger"
            to="/quality-checks"
          />
        )}
        {(ws?.qa_rejected_qty ?? 0) > 0 && (
          <MiniStat
            label="Rejected"
            value={ws!.qa_rejected_qty}
            icon={Ban}
            tone="danger"
            to="/quality-checks"
          />
        )}
        {(ws?.billing_ready_qty ?? 0) > 0 && (
          <MiniStat
            label="Billing Ready"
            value={ws!.billing_ready_qty}
            icon={Receipt}
            tone="success"
            to="/sales"
          />
        )}
        {(ws?.draft_invoices ?? 0) > 0 && (
          <MiniStat
            label="Draft Invoices"
            value={ws!.draft_invoices}
            icon={FileText}
            tone="warning"
            to="/sales"
          />
        )}
        {exceptionStats.pending > 0 && (
          <MiniStat
            label="Pending Approvals"
            value={exceptionStats.pending}
            icon={ShieldAlert}
            tone="danger"
          />
        )}
        {(ws?.active_pos ?? 0) > 0 && (
          <MiniStat
            label="Pending POs"
            value={ws!.active_pos}
            icon={Truck}
            tone="warning"
            to="/purchase-orders"
          />
        )}
        {(ws?.billing_blocked_count ?? 0) > 0 && (
          <MiniStat
            label="Billing Blocked"
            value={ws!.billing_blocked_count}
            icon={Ban}
            tone="danger"
            to="/sales"
          />
        )}
        {(ws?.zoho_failed ?? 0) > 0 && (
          <MiniStat
            label="Zoho Sync Failed"
            value={ws!.zoho_failed}
            icon={Plug}
            tone="danger"
            to="/zoho-integration"
          />
        )}
        {exceptionStats.approved > 0 && (
          <MiniStat
            label="Exceptions Approved"
            value={exceptionStats.approved}
            icon={CheckCircle2}
            tone="success"
          />
        )}
        {exceptionStats.rejected > 0 && (
          <MiniStat
            label="Exceptions Rejected"
            value={exceptionStats.rejected}
            icon={XCircle}
            tone="danger"
          />
        )}
        {exceptionStats.qa > 0 && (
          <MiniStat
            label="Exception QA"
            value={exceptionStats.qa}
            icon={AlertTriangle}
            tone="danger"
          />
        )}
        {exceptionStats.production > 0 && (
          <MiniStat
            label="Exception Production"
            value={exceptionStats.production}
            icon={Factory}
            tone="warning"
          />
        )}
        {exceptionStats.purchase > 0 && (
          <MiniStat
            label="Exception Purchase"
            value={exceptionStats.purchase}
            icon={ShoppingCart}
            tone="warning"
          />
        )}
        {!wsLoading &&
          ws &&
          Object.keys(ws).length === 0 &&
          Object.values(exceptionStats).every((v) => v === 0) && (
            <span className="text-xs text-muted-foreground py-1">No active workflow items.</span>
          )}
      </div>

      {/* ============ PRODUCTION TODAY ============ */}
      <section className="mb-6">
        <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
          <div className="flex items-center gap-2">
            <Factory className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              Production Today
            </h2>
            {productCount > 0 && (
              <Badge variant="outline" className="text-[10px] text-muted-foreground">
                {productCount}
              </Badge>
            )}
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search products by name or code..."
              className="pl-9 h-9"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {renderItems.map((item) => {
            if (item.kind === "header") {
              return (
                <div
                  key={`h-${item.product.id}`}
                  className="col-span-full mt-3 first:mt-0 flex items-center gap-3"
                >
                  <h3 className="text-[11px] font-semibold uppercase tracking-[0.15em] text-muted-foreground">
                    {item.product.name}
                  </h3>
                  <span className="h-px flex-1 bg-border/60" />
                  {item.product.code && (
                    <span className="text-[10px] font-mono text-muted-foreground">
                      {item.product.code}
                    </span>
                  )}
                </div>
              );
            }
            const e = todayEntries.find((x) => x.product_id === item.product.id);
            return (
              <div key={item.product.id}>
                <ProductCard
                  product={item.product}
                  entry={e}
                  standalone={!item.isSub}
                  onClick={() => setDetail({ product: item.product, entry: e })}
                />
              </div>
            );
          })}
          {productCount === 0 && (
            <div className="col-span-full rounded-xl border border-dashed border-border/60 p-10 text-center text-sm text-muted-foreground">
              {products.length === 0
                ? "No products yet."
                : search.trim()
                  ? "No products match your search."
                  : "No production targets set for today."}
            </div>
          )}
        </div>
      </section>

      {/* ============ PLAN VS ACTUAL + TIMELINE ============ */}
      <div className="mb-6 grid xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2">
          <ChartSwitcher
            entries={entries}
            defaultKind="bar"
            title="Plan vs Actual — last 30 days"
          />
        </div>
        <Panel className="p-5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground mb-4">
            Today's Production Timeline
          </p>
          {timelineNodes.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No timestamped production updates recorded yet today.
            </p>
          ) : (
            <ol className="space-y-0">
              {timelineNodes.map((n, i) => {
                const isLast = i === timelineNodes.length - 1;
                return (
                  <li key={n.id} className="relative flex gap-3 pb-4 last:pb-0">
                    {!isLast && (
                      <span
                        className="absolute left-[4px] top-3.5 bottom-0 w-px bg-border"
                        aria-hidden
                      />
                    )}
                    <span className="relative mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-primary ring-4 ring-primary/15" />
                    <div className="min-w-0 -mt-0.5">
                      <p className="text-xs font-semibold tabular-nums">{fmtTime12(n.time)}</p>
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        +{fmtNum(n.delta)} · Total {fmtNum(n.total)}
                      </p>
                    </div>
                  </li>
                );
              })}
              <li className="relative flex gap-3">
                <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full border border-muted-foreground" />
                <div className="-mt-0.5">
                  <p className="text-xs font-semibold tabular-nums text-muted-foreground">Target</p>
                  <p className="text-[11px] text-muted-foreground tabular-nums">
                    {fmtNum(stats.t)} units
                  </p>
                </div>
              </li>
            </ol>
          )}
        </Panel>
      </div>

      {/* ============ PRODUCTION HEALTH + QUICK ACTIONS ============ */}
      <div className="mb-6 grid lg:grid-cols-2 gap-4">
        <Panel className="p-5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground mb-1">
            Production Health
          </p>
          <p className="text-[11px] text-muted-foreground mb-3">
            Derived from today's production and quality data.
          </p>
          <div>
            {health.map((h) => (
              <div key={h.label} className="py-3 border-b border-border/50 last:border-0">
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="uppercase tracking-wider text-muted-foreground">{h.label}</span>
                  <span className="font-semibold tabular-nums">
                    {h.value == null ? "—" : `${h.value}%`}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-secondary overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${h.value ?? 0}%`,
                      background:
                        h.value == null
                          ? "transparent"
                          : h.value >= 85
                            ? "hsl(var(--success))"
                            : h.value >= 60
                              ? "hsl(var(--warning))"
                              : "hsl(var(--destructive))",
                    }}
                  />
                </div>
                {h.sub && <p className="text-[10px] text-muted-foreground mt-1.5">{h.sub}</p>}
              </div>
            ))}
          </div>
        </Panel>

        <Panel className="p-5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground mb-1">
            Quick Actions
          </p>
          <p className="text-[11px] text-muted-foreground mb-3">Jump to core workflows.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {QUICK_ACTIONS.map((a) => (
              <Link
                key={a.to}
                to={a.to}
                className="flex items-center gap-2.5 rounded-lg border border-border/60 bg-background/40 px-3 py-2.5 text-xs font-medium hover:border-primary/40 hover:bg-secondary/40 transition-colors"
              >
                <a.icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="leading-tight">{a.label}</span>
              </Link>
            ))}
          </div>
        </Panel>
      </div>

      {/* ============ EXCEPTIONS / APPROVALS ============ */}
      <div id="approvals" className="mb-6 scroll-mt-4">
        <div className="flex items-center gap-2 mb-4">
          <ShieldAlert className="h-5 w-5 text-warning" />
          <h2 className="font-display text-xl font-bold tracking-tight">Exceptions / Approvals</h2>
          {exceptionStats.pending > 0 && (
            <Badge variant="outline" className="bg-warning/10 text-warning border-warning/25">
              {exceptionStats.pending} pending
            </Badge>
          )}
        </div>

        {exceptionsLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : exceptions.length === 0 ? (
          <div className="rounded-xl border border-border/60 bg-card/60 p-8 text-center text-muted-foreground text-sm">
            No exceptions recorded.
          </div>
        ) : (
          <div className="rounded-xl border border-border/60 bg-card/60 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/60 text-muted-foreground">
                  <th className="text-left py-2.5 px-3 text-[11px] uppercase tracking-wider">
                    Type
                  </th>
                  <th className="text-left py-2.5 px-3 text-[11px] uppercase tracking-wider">
                    Module
                  </th>
                  <th className="text-left py-2.5 px-3 text-[11px] uppercase tracking-wider">
                    Product
                  </th>
                  <th className="text-right py-2.5 px-3 text-[11px] uppercase tracking-wider">
                    Qty
                  </th>
                  <th className="text-left py-2.5 px-3 text-[11px] uppercase tracking-wider">
                    Reason
                  </th>
                  <th className="text-left py-2.5 px-3 text-[11px] uppercase tracking-wider">
                    Requested By
                  </th>
                  <th className="text-center py-2.5 px-3 text-[11px] uppercase tracking-wider">
                    Status
                  </th>
                  <th className="text-left py-2.5 px-3 text-[11px] uppercase tracking-wider">
                    Date
                  </th>
                  <th className="text-right py-2.5 px-3 text-[11px] uppercase tracking-wider">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {exceptions.map((ex) => (
                  <tr
                    key={ex.id}
                    className="border-b border-border/40 last:border-0 hover:bg-secondary/30"
                  >
                    <td className="py-2.5 px-3">
                      <span className="font-medium text-xs">{ex.exception_type}</span>
                    </td>
                    <td className="py-2.5 px-3">
                      <Badge
                        variant="outline"
                        className={`text-xs ${
                          ex.module === "quality"
                            ? "bg-destructive/10 text-destructive border-destructive/25"
                            : ex.module === "production"
                              ? "bg-warning/10 text-warning border-warning/25"
                              : ex.module === "purchase"
                                ? "bg-blue-500/10 text-blue-400 border-blue-500/25"
                                : "bg-secondary text-muted-foreground border-border"
                        }`}
                      >
                        {ex.module}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-3 text-xs">
                      {ex.product_display_name ?? ex.product_name ?? "—"}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-xs">
                      {ex.quantity ?? "—"}
                    </td>
                    <td className="py-2.5 px-3 text-xs max-w-[200px] truncate text-muted-foreground">
                      {ex.reason}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-muted-foreground">
                      {ex.requested_by_name ?? "—"}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <Badge
                        variant="outline"
                        className={`text-xs ${
                          ex.status === "pending"
                            ? "bg-warning/10 text-warning border-warning/25"
                            : ex.status === "approved"
                              ? "bg-success/10 text-success border-success/25"
                              : "bg-destructive/10 text-destructive border-destructive/25"
                        }`}
                      >
                        {ex.status}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-3 text-xs text-muted-foreground">
                      {new Date(ex.created_at).toLocaleDateString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {ex.status === "pending" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs gap-1"
                          onClick={() => {
                            setReviewDialog(ex);
                            setReviewReason("");
                            setReviewDecision("approved");
                          }}
                        >
                          <ShieldAlert className="h-3 w-3" /> Review
                        </Button>
                      )}
                      {ex.status !== "pending" && ex.reviewed_at && (
                        <span className="text-xs text-muted-foreground">
                          {ex.reviewed_by_name} —{" "}
                          {new Date(ex.reviewed_at).toLocaleDateString("en-IN")}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ============ PRODUCT DETAIL DRAWER ============ */}
      <Sheet open={detail !== null} onOpenChange={(o) => !o && setDetail(null)}>
        <SheetContent className="w-full sm:max-w-md overflow-y-auto">
          {detail && (
            <>
              <SheetHeader>
                <SheetTitle className="font-display text-xl tracking-tight flex items-center gap-2 flex-wrap">
                  {detail.product.name}
                  {detail.product.code && (
                    <span className="text-xs px-1.5 py-0.5 rounded bg-primary/10 text-primary font-mono font-normal">
                      {detail.product.code}
                    </span>
                  )}
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground">
                  Production details for{" "}
                  {new Date().toLocaleDateString(undefined, {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                  })}
                </SheetDescription>
              </SheetHeader>
              <ProductDetail entry={detail.entry} unit={detail.product.unit} />
              <Button variant="outline" className="w-full mt-4" asChild>
                <Link to="/production-order">View Production Order</Link>
              </Button>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* ============ REVIEW DIALOG ============ */}
      <Dialog
        open={!!reviewDialog}
        onOpenChange={(open) => {
          if (!open) {
            setReviewDialog(null);
            setReviewReason("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Review Exception</DialogTitle>
          </DialogHeader>
          {reviewDialog && (
            <div className="space-y-4">
              <div className="text-sm space-y-1">
                <p>
                  <span className="font-medium">Type:</span> {reviewDialog.exception_type}
                </p>
                <p>
                  <span className="font-medium">Module:</span> {reviewDialog.module}
                </p>
                {reviewDialog.product_display_name && (
                  <p>
                    <span className="font-medium">Product:</span>{" "}
                    {reviewDialog.product_display_name}
                  </p>
                )}
                {reviewDialog.quantity != null && (
                  <p>
                    <span className="font-medium">Quantity:</span> {reviewDialog.quantity}
                  </p>
                )}
                <p>
                  <span className="font-medium">Reason:</span> {reviewDialog.reason}
                </p>
                <p>
                  <span className="font-medium">Requested by:</span>{" "}
                  {reviewDialog.requested_by_name}
                </p>
              </div>
              <div>
                <Label className="mb-1.5 block">Decision *</Label>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant={reviewDecision === "approved" ? "default" : "outline"}
                    className="gap-1"
                    onClick={() => setReviewDecision("approved")}
                  >
                    <CheckCircle2 className="h-3 w-3" /> Approve
                  </Button>
                  <Button
                    size="sm"
                    variant={reviewDecision === "rejected" ? "default" : "outline"}
                    className="gap-1"
                    onClick={() => setReviewDecision("rejected")}
                  >
                    <XCircle className="h-3 w-3" /> Reject
                  </Button>
                </div>
              </div>
              <div>
                <Label className="mb-1.5 block">
                  {reviewDecision === "approved" ? "Approval Reason *" : "Rejection Reason *"}
                </Label>
                <Textarea
                  value={reviewReason}
                  onChange={(e) => setReviewReason(e.target.value)}
                  placeholder={
                    reviewDecision === "approved"
                      ? "Why is this exception approved?"
                      : "Why is this exception rejected?"
                  }
                  rows={3}
                />
                {!reviewReason.trim() && (
                  <p className="text-xs text-destructive mt-1">Reason is required</p>
                )}
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setReviewDialog(null);
                setReviewReason("");
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={!reviewReason.trim() || reviewMutation.isPending}
              variant={reviewDecision === "approved" ? "default" : "destructive"}
              onClick={() => {
                if (reviewDialog && reviewReason.trim()) {
                  reviewMutation.mutate({
                    exceptionId: reviewDialog.id,
                    status: reviewDecision,
                    reason: reviewReason.trim(),
                  });
                }
              }}
            >
              {reviewMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
              {reviewDecision === "approved" ? "Approve" : "Reject"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

/* ------------------------------------------------------------------ */
/* Local presentation helpers                                          */
/* ------------------------------------------------------------------ */

const Panel = ({ className, children }: { className?: string; children: ReactNode }) => (
  <section className={cn("rounded-xl border border-border/60 bg-card/60", className)}>
    {children}
  </section>
);

const KpiTile = ({
  label,
  value,
  sub,
  icon: Icon,
  tone = "default",
  priority = false,
  to,
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon: LucideIcon;
  tone?: "default" | "success" | "danger" | "warning";
  priority?: boolean;
  to?: string;
}) => {
  const display = typeof value === "number" ? fmtNum(value) : String(value);
  const body = (
    <div
      className={cn(
        "h-full rounded-xl border p-4 transition-colors",
        priority ? "border-primary/40 bg-primary/5" : "border-border/60 bg-card/60",
        to && "hover:border-primary/40 hover:bg-secondary/40 cursor-pointer",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-muted-foreground">
          {label}
        </p>
        <Icon
          className={cn(
            "h-3.5 w-3.5 shrink-0",
            tone === "success"
              ? "text-success"
              : tone === "danger"
                ? "text-destructive"
                : tone === "warning"
                  ? "text-warning"
                  : "text-muted-foreground",
          )}
        />
      </div>
      <p
        className={cn(
          "mt-2 text-2xl font-semibold tabular-nums leading-none",
          tone === "success" && "text-success",
          tone === "danger" && "text-destructive",
          tone === "warning" && "text-warning",
        )}
      >
        {display}
      </p>
      {sub && <p className="mt-1.5 text-[11px] text-muted-foreground truncate">{sub}</p>}
    </div>
  );
  return to ? (
    <Link to={to} className="block h-full">
      {body}
    </Link>
  ) : (
    body
  );
};

const MiniStat = ({
  label,
  value,
  icon: Icon,
  tone = "default",
  to,
}: {
  label: string;
  value: number;
  icon: LucideIcon;
  tone?: "default" | "success" | "danger" | "warning";
  to?: string;
}) => {
  const body = (
    <span
      className={cn(
        "inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs",
        tone === "success"
          ? "border-success/30 bg-success/5"
          : tone === "danger"
            ? "border-destructive/30 bg-destructive/5"
            : tone === "warning"
              ? "border-warning/30 bg-warning/5"
              : "border-border/60 bg-card/60",
        to && "hover:border-primary/40 transition-colors cursor-pointer",
      )}
    >
      <Icon
        className={cn(
          "h-3.5 w-3.5 shrink-0",
          tone === "success"
            ? "text-success"
            : tone === "danger"
              ? "text-destructive"
              : tone === "warning"
                ? "text-warning"
                : "text-muted-foreground",
        )}
      />
      <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</span>
      <span className="font-semibold tabular-nums text-sm">{fmtNum(value)}</span>
    </span>
  );
  return to ? <Link to={to}>{body}</Link> : body;
};

const DetailRow = ({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) => (
  <div className="flex items-center justify-between gap-3 py-2.5 border-b border-border/50 last:border-0 text-sm">
    <span className="text-muted-foreground">{label}</span>
    <span className={cn("font-medium tabular-nums text-right", tone)}>{value}</span>
  </div>
);

const ProductDetail = ({ entry, unit }: { entry?: ProductionEntry; unit?: string }) => {
  const t = entry?.target_qty ?? 0;
  const c = entry?.completed_qty ?? 0;
  const mp = entry?.manpower ?? 0;
  const remaining = Math.max(t - c, 0);
  const achievement = pct(c, t);
  const perWorker = mp > 0 ? Math.round((c / mp) * 10) / 10 : 0;
  const u = unit || "units";

  if (!entry) {
    return (
      <div className="rounded-lg border border-dashed border-border/60 p-6 text-center text-xs text-muted-foreground mt-4">
        No production entry recorded for today. Set a target from Monthly Target or Daily Overview.
      </div>
    );
  }

  return (
    <div className="mt-4">
      <div className="mb-4">
        <StatusBadge completed={c} target={t} />
      </div>
      <DetailRow
        label="Target"
        value={
          <>
            {fmtNum(t)} <span className="text-xs text-muted-foreground font-normal">{u}</span>
          </>
        }
      />
      <DetailRow
        label="Completed"
        value={
          <span className="text-success">
            {fmtNum(c)} <span className="text-xs text-muted-foreground font-normal">{u}</span>
          </span>
        }
      />
      <DetailRow label="Remaining" value={`${fmtNum(remaining)} ${u}`} />
      <DetailRow label="Achievement" value={`${achievement}%`} />
      <DetailRow label="Manpower" value={mp > 0 ? fmtNum(mp) : "—"} />
      <DetailRow label="Productivity" value={mp > 0 ? `${fmtNum(perWorker)} ${u}/worker` : "—"} />
      <DetailRow label="Notes" value={entry.notes || "—"} />
      <DetailRow
        label="Delay reason"
        value={entry.delay_reason || "—"}
        tone="text-muted-foreground font-normal"
      />
      <DetailRow
        label="Last updated"
        value={
          entry.updated_at
            ? new Date(entry.updated_at).toLocaleString("en-IN", {
                day: "2-digit",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })
            : "—"
        }
        tone="text-muted-foreground font-normal"
      />
      <DetailRow
        label="Created"
        value={
          entry.created_at
            ? new Date(entry.created_at).toLocaleDateString("en-IN", {
                day: "2-digit",
                month: "short",
                year: "numeric",
              })
            : "—"
        }
        tone="text-muted-foreground font-normal"
      />
    </div>
  );
};
