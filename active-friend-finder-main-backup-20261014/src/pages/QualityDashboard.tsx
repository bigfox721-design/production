import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { KpiCard } from "@/components/KpiCard";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BranchBadge } from "@/components/BranchBadge";
import { NotificationBell } from "@/components/NotificationBell";
import { supabase } from "@/integrations/supabase/client";
import { useBranch } from "@/hooks/useBranch";
import { todayISO } from "@/lib/format";
import {
  ClipboardCheck,
  CheckCircle2,
  XCircle,
  Clock,
  Loader2,
  Calendar,
  AlertTriangle,
  Download,
  RotateCcw,
  ShieldAlert,
  ArrowRight,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Link } from "@/lib/router-shim";
import * as XLSX from "xlsx";
import { toast } from "sonner";

export default function QualityDashboard() {
  const { branchId } = useBranch();
  const [selectedDate, setSelectedDate] = useState(todayISO());

  const { data: checks = [], isLoading } = useQuery({
    queryKey: ["quality_checks", branchId, selectedDate],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("quality_checks")
        .select("*")
        .eq("branch_id", branchId!)
        .eq("checked_at", selectedDate)
        .order("created_at", { ascending: false });
      if (error) throw error;

      const rows = data ?? [];
      const productIds = [...new Set(rows.map((r: any) => r.product_id))];
      const { data: prods } = await supabase.from("products").select("id, name").in("id", productIds);
      const { data: subs } = await supabase.from("sub_products").select("id, name, product_id").in("id", productIds);
      const prodMap = new Map<string, string>((prods ?? []).map((p: any) => [p.id, p.name]));
      const parentIds = [...new Set((subs ?? []).map((s: any) => s.product_id).filter(Boolean))];
      if (parentIds.length > 0) {
        const { data: parentProds } = await supabase.from("products").select("id, name").in("id", parentIds);
        (parentProds ?? []).forEach((p: any) => prodMap.set(p.id, p.name));
      }
      const subMap = new Map<string, { name: string; parentName: string }>((subs ?? []).map((s: any) => [s.id, { name: s.name, parentName: prodMap.get(s.product_id) ?? "" }]));

      return rows.map((row: any) => {
        const sub = subMap.get(row.product_id);
        return {
          ...row,
          displayName: sub ? `${sub.name} (${sub.parentName})` : (prodMap.get(row.product_id) ?? row.product_id),
        };
      });
    },
  });

  const { data: pendingEntries = [] } = useQuery({
    queryKey: ["pending_qc", branchId, selectedDate],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("production_entries")
        .select("id, product_id, completed_qty, entry_date, product:products(name)")
        .eq("branch_id", branchId!)
        .eq("entry_date", selectedDate);
      if (error) throw error;
      return (data ?? []) as {
        id: string;
        product_id: string;
        completed_qty: number;
        entry_date: string;
        product: { name: string } | null;
      }[];
    },
  });

  const { data: subProducts = [] } = useQuery({
    queryKey: ["sub_products", "qc-dashboard", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("sub_products")
        .select("id, product_id, name")
        .order("name");
      if (error) throw error;
      return data as { id: string; product_id: string; name: string }[];
    },
  });

  const { data: todayChecks = [] } = useQuery({
    queryKey: ["quality_checks_today", branchId, selectedDate],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("quality_checks")
        .select("product_id, passed_qty, rejected_qty")
        .eq("branch_id", branchId!)
        .eq("checked_at", selectedDate);
      if (error) throw error;
      return (data ?? []) as { product_id: string; passed_qty: number; rejected_qty: number }[];
    },
  });

  const { data: pastEntries = [] } = useQuery({
    queryKey: ["past_production_no_qc", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      const cutoff = yesterday.toISOString().slice(0, 10);

      const { data: entries, error: eErr } = await (supabase as any)
        .from("production_entries")
        .select("id, product_id, completed_qty, entry_date, product:products(name)")
        .eq("branch_id", branchId!)
        .lt("entry_date", cutoff)
        .gt("completed_qty", 0)
        .order("entry_date", { ascending: false });
      if (eErr) throw eErr;

      if (!entries?.length) return [];

      const allProductIds = [...new Set(entries.map((e: any) => e.product_id))];
      const { data: checks } = await (supabase as any)
        .from("quality_checks")
        .select("product_id, checked_at, passed_qty, rejected_qty, delivered_qty")
        .eq("branch_id", branchId!)
        .in("product_id", allProductIds);

      const checkMap = new Map<string, number>();
      for (const c of (checks ?? []) as any[]) {
        const total = (c.passed_qty ?? 0) + (c.rejected_qty ?? 0) + (c.delivered_qty ?? 0);
        const key = `${c.product_id}|${c.checked_at}`;
        checkMap.set(key, (checkMap.get(key) ?? 0) + total);
      }

      return entries
        .filter((e: any) => {
          const key = `${e.product_id}|${e.entry_date}`;
          const checked = checkMap.get(key) ?? 0;
          return checked < (e.completed_qty ?? 0);
        })
        .map((e: any) => {
          const key = `${e.product_id}|${e.entry_date}`;
          const checked = checkMap.get(key) ?? 0;
          return {
            id: e.id,
            productId: e.product_id,
            productName: (e.product as any)?.name ?? e.product_id,
            date: e.entry_date,
            produced: e.completed_qty ?? 0,
            checked,
            remaining: (e.completed_qty ?? 0) - checked,
          };
        });
    },
  });

  const checkedQtyMap = new Map<string, number>();
  for (const c of todayChecks) {
    const total = (c.passed_qty ?? 0) + (c.rejected_qty ?? 0);
    checkedQtyMap.set(c.product_id, (checkedQtyMap.get(c.product_id) ?? 0) + total);
  }

  const productionStatus = pendingEntries.map((entry) => {
    const produced = entry.completed_qty ?? 0;
    const checked = checkedQtyMap.get(entry.product_id) ?? 0;
    const productName = (entry.product as any)?.name ?? entry.product_id;

    let qcStatus: "done" | "pending" | "partial";
    if (checked >= produced && produced > 0) {
      qcStatus = "done";
    } else if (checked > 0 && checked < produced) {
      qcStatus = "partial";
    } else {
      qcStatus = "pending";
    }

    return {
      id: entry.id,
      productId: entry.product_id,
      productName,
      date: entry.entry_date,
      produced,
      checked,
      qcStatus,
    };
  });

  const stats = {
    totalChecks: checks.length,
    passed: checks.filter((c: any) => (c.rejected_qty ?? 0) === 0).length,
    failed: checks.filter((c: any) => (c.rejected_qty ?? 0) > 0).length,
    pending: productionStatus.filter((p) => p.qcStatus === "pending").length,
    withoutQC: productionStatus.filter((p) => p.qcStatus !== "done").length,
    overdueQC: pastEntries.length,
  };

  // Rework pending
  const { data: reworkPending = [] } = useQuery({
    queryKey: ["rework_pending", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("rework_orders")
        .select("*, products!inner(name), sub_products(name)")
        .eq("branch_id", branchId!)
        .in("status", ["pending", "in_progress"]);
      if (error) throw error;
      return (data ?? []).map((r: any) => ({
        ...r,
        product_name: r.products?.name ?? "Unknown",
        sub_product_name: r.sub_products?.name,
      }));
    },
  });

  // Pending reinspection (qa_status = 'pending_reinspection')
  const { data: pendingReinspection = [] } = useQuery({
    queryKey: ["pending_reinspection", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("finished_goods")
        .select("*, products!inner(name), sub_products(name)")
        .eq("branch_id", branchId!)
        .eq("qa_status", "pending_reinspection");
      if (error) throw error;
      return (data ?? []).map((fg: any) => ({
        ...fg,
        product_name: fg.products?.name ?? "Unknown",
        sub_product_name: fg.sub_products?.name,
      }));
    },
  });

  const isToday = selectedDate === todayISO();

  const { data: pastChecks = [] } = useQuery({
    queryKey: ["past_quality_checks", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("quality_checks")
        .select("*, product:products(name), sub:sub_products(name, product:products(name))")
        .eq("branch_id", branchId!)
        .neq("checked_at", selectedDate)
        .order("checked_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((row: any) => {
        const subName = row.sub?.name;
        const parentName = row.sub?.product?.name;
        const productName = row.product?.name ?? row.product_id;
        return {
          ...row,
          displayName: subName ? `${subName} (${parentName})` : productName,
        };
      });
    },
  });

  const exportDashboard = () => {
    const rows: any[] = [];
    for (const c of checks) {
      rows.push({
        Date: c.checked_at,
        Product: (c as any).products?.name ?? "",
        Total: c.total_produced,
        Passed: c.passed_qty,
        Rejected: c.rejected_qty,
        Status: c.rejected_qty === 0 ? "Pass" : "Fail",
        Notes: c.quality_notes ?? "",
      });
    }
    if (rows.length === 0) return toast.error("No data to export");
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Quality Dashboard");
    XLSX.writeFile(wb, `quality-dashboard-${selectedDate}.xlsx`);
    toast.success("Dashboard exported to Excel");
  };

  return (
    <AppShell>
        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="font-display text-3xl md:text-4xl font-bold tracking-tight">
            Quality <span className="text-gradient">Dashboard</span>
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {new Date().toLocaleDateString(undefined, {
              weekday: "long",
              month: "long",
              day: "numeric",
              year: "numeric",
            })}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <BranchBadge />
          <NotificationBell />
          <Button variant="outline" size="sm" onClick={exportDashboard} className="gap-1">
            <Download className="h-3.5 w-3.5" /> Export
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-6 gap-4 mb-6">
        <KpiCard
          label={isToday ? "Total Checks Today" : "Total Checks"}
          value={stats.totalChecks}
          icon={ClipboardCheck}
        />
        <KpiCard
          label="Pending QC"
          value={stats.pending}
          icon={Clock}
          tone={stats.pending > 0 ? "warning" : "default"}
        />
        <KpiCard
          label="Without QC"
          value={stats.withoutQC}
          icon={AlertTriangle}
          tone={stats.withoutQC > 0 ? "danger" : "default"}
        />
        <KpiCard
          label="Overdue (No QC)"
          value={stats.overdueQC}
          icon={AlertTriangle}
          tone={stats.overdueQC > 0 ? "danger" : "default"}
        />
        <KpiCard
          label="Passed"
          value={stats.passed}
          icon={CheckCircle2}
          tone="success"
        />
        <KpiCard
          label="Failed"
          value={stats.failed}
          icon={XCircle}
          tone={stats.failed > 0 ? "danger" : "default"}
        />
      </div>

      {/* Rework & Reinspection KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-6">
        <KpiCard
          label="Rework Pending"
          value={reworkPending.length}
          icon={RotateCcw}
          tone={reworkPending.length > 0 ? "warning" : "default"}
        />
        <KpiCard
          label="Pending Reinspection"
          value={pendingReinspection.length}
          icon={ClipboardCheck}
          tone={pendingReinspection.length > 0 ? "warning" : "default"}
        />
        <KpiCard
          label="Manager Review Required"
          value={0}
          icon={ShieldAlert}
          tone="default"
        />
      </div>

      {/* Action Required */}
      {(reworkPending.length > 0 || pendingReinspection.length > 0) && (
        <Card className="p-5 mb-6 border-amber-500/30 bg-amber-500/5">
          <div className="flex items-center gap-2 mb-4">
            <AlertTriangle className="h-5 w-5 text-amber-600" />
            <h2 className="text-base font-semibold text-amber-700">Action Required</h2>
          </div>
          <div className="space-y-2">
            {reworkPending.map((r: any) => (
              <Link key={r.id} to="/production-order">
                <div className="flex items-center justify-between p-2.5 rounded-lg hover:bg-amber-500/10 transition-colors cursor-pointer group">
                  <div className="flex items-center gap-3">
                    <RotateCcw className="h-4 w-4 text-orange-600" />
                    <span className="text-sm">{r.product_name}{r.sub_product_name ? ` (${r.sub_product_name})` : ""} — {r.rework_qty} units rework {r.status === 'pending' ? 'pending' : 'in progress'}</span>
                    <Badge variant="outline" className="text-[10px] bg-orange-100 text-orange-700">Rework</Badge>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                </div>
              </Link>
            ))}
            {pendingReinspection.map((fg: any) => (
              <Link key={fg.id} to="/quality-checks">
                <div className="flex items-center justify-between p-2.5 rounded-lg hover:bg-amber-500/10 transition-colors cursor-pointer group">
                  <div className="flex items-center gap-3">
                    <ClipboardCheck className="h-4 w-4 text-blue-600" />
                    <span className="text-sm">{fg.product_name}{fg.sub_product_name ? ` (${fg.sub_product_name})` : ""} — {fg.quantity} units pending reinspection</span>
                    <Badge variant="outline" className="text-[10px] bg-blue-100 text-blue-700">Reinspection</Badge>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                </div>
              </Link>
            ))}
          </div>
        </Card>
      )}

      <div className="grid md:grid-cols-2 gap-6">
        <Link to="/quality-checks">
          <Card className="p-6 glass hover:border-primary/40 transition-colors cursor-pointer">
            <div className="flex items-center gap-4">
              <div className="h-12 w-12 rounded-xl bg-primary/10 grid place-items-center">
                <ClipboardCheck className="h-6 w-6 text-primary" />
              </div>
              <div>
                <h3 className="font-semibold">Quality Checks</h3>
                <p className="text-sm text-muted-foreground">
                  {stats.pending} pending reviews
                </p>
              </div>
            </div>
          </Card>
        </Link>

        <Link to="/inventory">
          <Card className="p-6 glass hover:border-primary/40 transition-colors cursor-pointer">
            <div className="flex items-center gap-4">
              <div className="h-12 w-12 rounded-xl bg-primary/10 grid place-items-center">
                <CheckCircle2 className="h-6 w-6 text-primary" />
              </div>
              <div>
                <h3 className="font-semibold">Stock Status</h3>
                <p className="text-sm text-muted-foreground">
                  View finished goods inventory
                </p>
              </div>
            </div>
          </Card>
        </Link>
      </div>

      {productionStatus.length > 0 && (
        <Card className="p-5 mt-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="h-4.5 w-4.5 text-primary" />
              <h2 className="text-base font-semibold">
                Production QC Status — {productionStatus.length} products
              </h2>
            </div>
            <Link
              to="/quality-checks"
              className="text-xs text-primary hover:underline font-medium"
            >
              Record QC →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-xs font-medium text-muted-foreground">
                  <th className="text-left py-2 px-2">Product</th>
                  <th className="text-left py-2 px-2">Date</th>
                  <th className="text-right py-2 px-2">Produced</th>
                  <th className="text-right py-2 px-2">QC Checked</th>
                  <th className="text-center py-2 px-2">QC Status</th>
                </tr>
              </thead>
              <tbody>
                {productionStatus.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b last:border-0 hover:bg-secondary/20"
                  >
                    <td className="py-2.5 px-2 font-medium">
                      {row.productName}
                    </td>
                    <td className="py-2.5 px-2 text-muted-foreground">
                      {new Date(row.date + "T00:00:00").toLocaleDateString()}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums">
                      {row.produced}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums">
                      {row.checked}
                    </td>
                    <td className="py-2.5 px-2 text-center">
                      <span
                        className={`text-xs px-2.5 py-1 rounded-full font-medium ${
                          row.qcStatus === "done"
                            ? "bg-emerald-500/10 text-emerald-700"
                            : row.qcStatus === "partial"
                            ? "bg-amber-500/10 text-amber-700"
                            : "bg-red-500/10 text-red-700"
                        }`}
                      >
                        {row.qcStatus === "done"
                          ? "Done"
                          : row.qcStatus === "partial"
                          ? "On Process"
                          : "Pending"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {productionStatus.length === 0 && !isLoading && (
        <Card className="p-5 mt-6">
          <div className="flex items-center gap-2 mb-2">
            <CheckCircle2 className="h-4.5 w-4.5 text-emerald-500" />
            <h2 className="text-base font-semibold">No Production Today</h2>
          </div>
          <p className="text-sm text-muted-foreground">
            No production entries found for {isToday ? "today" : "this date"}.
          </p>
        </Card>
      )}

      {pastEntries.length > 0 && (
        <Card className="p-5 mt-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4.5 w-4.5 text-red-500" />
              <h2 className="text-base font-semibold">
                Past Production Without QC — {pastEntries.length} entries
              </h2>
            </div>
            <Link
              to="/quality-checks"
              className="text-xs text-primary hover:underline font-medium"
            >
              Record QC →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-xs font-medium text-muted-foreground">
                  <th className="text-left py-2 px-2">Product</th>
                  <th className="text-left py-2 px-2">Date</th>
                  <th className="text-right py-2 px-2">Produced</th>
                  <th className="text-right py-2 px-2">QC Checked</th>
                  <th className="text-right py-2 px-2">Remaining</th>
                  <th className="text-center py-2 px-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {pastEntries.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b last:border-0 hover:bg-red-500/5"
                  >
                    <td className="py-2.5 px-2 font-medium">
                      {row.productName}
                    </td>
                    <td className="py-2.5 px-2 text-muted-foreground">
                      {new Date(row.date + "T00:00:00").toLocaleDateString()}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums">
                      {row.produced}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums">
                      {row.checked}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums text-red-600 font-medium">
                      {row.remaining}
                    </td>
                    <td className="py-2.5 px-2 text-center">
                      <span
                        className={`text-xs px-2.5 py-1 rounded-full font-medium ${
                          row.checked === 0
                            ? "bg-red-500/10 text-red-700"
                            : "bg-amber-500/10 text-amber-700"
                        }`}
                      >
                        {row.checked === 0 ? "Pending" : "On Process"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {isLoading && (
        <div className="flex justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      )}

      {checks.length > 0 && (
        <Card className="p-5 mt-6">
          <h2 className="text-base font-semibold mb-4">
            {isToday ? "Today's" : "Selected Date's"} Quality Checks
          </h2>
          <div className="space-y-3">
            {checks.slice(0, 10).map((check: any) => (
              <div
                key={check.id}
                className="flex items-center justify-between p-3 rounded-lg bg-secondary/30"
              >
                <div>
                  <p className="text-sm font-medium">
                    {check.displayName}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {check.checked_at} — Total: {check.total_produced} | Passed: {check.passed_qty} | Rejected: {check.rejected_qty} | Delivered: {check.delivered_qty}
                  </p>
                </div>
                <span
                  className={`text-xs px-2 py-1 rounded-full font-medium ${
                    check.rejected_qty === 0
                      ? "bg-emerald-500/10 text-emerald-700"
                      : "bg-red-500/10 text-red-700"
                  }`}
                >
                  {check.rejected_qty === 0 ? "Pass" : "Fail"}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {pastChecks.length > 0 && (
        <Card className="p-5 mt-6">
          <h2 className="text-base font-semibold mb-4">
            Past Quality Checks — {pastChecks.length}
          </h2>
          <div className="space-y-3">
            {pastChecks.map((check: any) => (
              <div
                key={check.id}
                className="flex items-center justify-between p-3 rounded-lg bg-secondary/30"
              >
                <div>
                  <p className="text-sm font-medium">
                    {check.displayName}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {check.checked_at} — Total: {check.total_produced} | Passed: {check.passed_qty} | Rejected: {check.rejected_qty} | Delivered: {check.delivered_qty}
                  </p>
                </div>
                <span
                  className={`text-xs px-2 py-1 rounded-full font-medium ${
                    check.rejected_qty === 0
                      ? "bg-emerald-500/10 text-emerald-700"
                      : "bg-red-500/10 text-red-700"
                  }`}
                >
                  {check.rejected_qty === 0 ? "Pass" : "Fail"}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </AppShell>
  );
}
