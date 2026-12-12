import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { KpiCard } from "@/components/KpiCard";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { BranchBadge } from "@/components/BranchBadge";
import { NotificationBell } from "@/components/NotificationBell";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { useBranch } from "@/hooks/useBranch";
import { useRole } from "@/hooks/useRole";
import { useConfirmInvoice, useCancelInvoice } from "@/hooks/useSales";
import { todayISO } from "@/lib/format";
import {
  ShoppingCart,
  Receipt,
  TrendingUp,
  Loader2,
  Calendar,
  ShieldCheck,
  FileText,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Package,
  Ban,
  Users,
  Truck,
  Clock,
} from "lucide-react";
import { Link } from "@/lib/router-shim";
import { toast } from "sonner";

export default function AccountsDashboard() {
  const { branchId } = useBranch();
  const { role } = useRole();
  const qc = useQueryClient();
  const confirmInvoice = useConfirmInvoice();
  const cancelInvoice = useCancelInvoice();
  const [selectedDate, setSelectedDate] = useState(todayISO());
  const [cancelTarget, setCancelTarget] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  const isAccounts = role?.role === "accounts";

  // Today's invoices
  const { data: sales = [], isLoading: salesLoading } = useQuery({
    queryKey: ["sales", branchId, selectedDate],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("sales_entries")
        .select("*, products!inner(name)")
        .eq("branch_id", branchId!)
        .eq("sale_date", selectedDate)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  // Draft invoices pending confirmation
  const { data: draftInvoices = [] } = useQuery({
    queryKey: ["sales_draft", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("sales_entries")
        .select("*")
        .eq("branch_id", branchId!)
        .eq("status", "draft")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  // Billing queue — available approved stock
  const { data: billingQueue = [] } = useQuery({
    queryKey: ["billing_queue", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("billing_queue_view")
        .select("*")
        .eq("branch_id", branchId!)
        .order("available_qty", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  // Billing blocked items
  const { data: billingBlocked = [] } = useQuery({
    queryKey: ["billing_blocked", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("billing_blocked_view")
        .select("*")
        .eq("branch_id", branchId!)
        .order("produced_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  // Invoice counts by status
  const { data: invoiceCounts } = useQuery({
    queryKey: ["invoice_counts", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("sales_entries")
        .select("status, quantity")
        .eq("branch_id", branchId!);
      if (error) throw error;
      const rows = (data ?? []) as { status: string | null; quantity: number }[];
      return {
        draft: rows.filter((r) => r.status === "draft").length,
        confirmed: rows.filter((r) => r.status === "confirmed").length,
        cancelled: rows.filter((r) => r.status === "cancelled").length,
        totalQty: rows
          .filter((r) => r.status === "confirmed")
          .reduce((sum: number, r) => sum + (r.quantity ?? 0), 0),
      };
    },
  });

  // Purchase requests
  const { data: purchaseRequests = [] } = useQuery({
    queryKey: ["purchase_requests", branchId, selectedDate],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("purchase_requests")
        .select("*")
        .eq("branch_id", branchId!)
        .gte("created_at", selectedDate + "T00:00:00")
        .lte("created_at", selectedDate + "T23:59:59")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  // Customer fulfillment stats
  const { data: fulfillmentSummary = [] } = useQuery({
    queryKey: ["customer_fulfillment_summary", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("customer_fulfillment_summary")
        .select("*")
        .eq("branch_id", branchId!);
      if (error) throw error;
      return data ?? [];
    },
  });

  // Zoho sync queue
  const { data: zohoSyncQueue = [] } = useQuery({
    queryKey: ["zoho_sync_queue", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("zoho_sync_queue")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const totalBillable = billingQueue.reduce((sum: number, b: any) => sum + (b.available_qty ?? 0), 0);
  const totalApproved = billingQueue.reduce((sum: number, b: any) => sum + (b.approved_qty ?? 0), 0);
  const totalBilled = billingQueue.reduce((sum: number, b: any) => sum + (b.billed_qty ?? 0), 0);

  const stats = {
    draftCount: invoiceCounts?.draft ?? draftInvoices.length,
    confirmedCount: invoiceCounts?.confirmed ?? 0,
    cancelledCount: invoiceCounts?.cancelled ?? 0,
    confirmedQty: invoiceCounts?.totalQty ?? 0,
    purchaseRequests: purchaseRequests.length,
    pendingPayments: purchaseRequests.filter((r: any) => r.status === "approved").length,
  };

  const fulfillmentStats = {
    total: fulfillmentSummary.length,
    readyForFulfillment: fulfillmentSummary.filter((r: any) => r.status === 'pending' && r.remaining_qty > 0).length,
    pendingBilling: fulfillmentSummary.filter((r: any) => r.pending_fulfilled > 0).length,
    partiallyFulfilled: fulfillmentSummary.filter((r: any) => r.status === 'partially_fulfilled').length,
    fullyFulfilled: fulfillmentSummary.filter((r: any) => r.status === 'fulfilled').length,
    totalRequired: fulfillmentSummary.reduce((s: number, r: any) => s + (r.required_qty ?? 0), 0),
    totalFulfilled: fulfillmentSummary.reduce((s: number, r: any) => s + (r.fulfilled_qty ?? 0), 0),
  };

  const zohoStats = {
    queued: zohoSyncQueue.filter((q: any) => q.status === 'queued').length,
    syncing: zohoSyncQueue.filter((q: any) => q.status === 'syncing').length,
    synced: zohoSyncQueue.filter((q: any) => q.status === 'synced').length,
    failed: zohoSyncQueue.filter((q: any) => q.status === 'failed').length,
  };

  const isToday = selectedDate === todayISO();

  const handleConfirm = async (saleId: string) => {
    try {
      await (confirmInvoice as any).mutateAsync({ sale_id: saleId });
      toast.success("Invoice confirmed — approved stock deducted");
      qc.invalidateQueries({ queryKey: ["sales"] });
      qc.invalidateQueries({ queryKey: ["sales_draft"] });
      qc.invalidateQueries({ queryKey: ["billing_queue"] });
    } catch (e: any) {
      toast.error(e?.message ?? "Failed to confirm invoice");
    }
  };

  const handleCancel = async (saleId: string) => {
    try {
      await (cancelInvoice as any).mutateAsync({
        sale_id: saleId,
        cancel_reason: cancelReason || undefined,
      });
      toast.success("Invoice cancelled — stock restored if confirmed");
      qc.invalidateQueries({ queryKey: ["sales"] });
      qc.invalidateQueries({ queryKey: ["sales_draft"] });
      qc.invalidateQueries({ queryKey: ["billing_queue"] });
      setCancelTarget(null);
      setCancelReason("");
    } catch (e: any) {
      toast.error(e?.message ?? "Failed to cancel invoice");
    }
  };

  return (
    <AppShell>
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="font-display text-3xl md:text-4xl font-bold tracking-tight">
            Accounts <span className="text-gradient">Dashboard</span>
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
        </div>
      </div>

      {/* Billing KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-6">
        <KpiCard
          label="Ready for Billing"
          value={totalBillable}
          icon={Package}
          tone={totalBillable > 0 ? "success" : "default"}
        />
        <KpiCard
          label="Draft Invoices"
          value={stats.draftCount}
          icon={FileText}
          tone={stats.draftCount > 0 ? "warning" : "default"}
        />
        <KpiCard
          label="Confirmed Invoices"
          value={stats.confirmedCount}
          icon={CheckCircle2}
          tone="success"
        />
        <KpiCard
          label="Cancelled"
          value={stats.cancelledCount}
          icon={XCircle}
          tone={stats.cancelledCount > 0 ? "danger" : "default"}
        />
        <KpiCard
          label="Billing Blocked"
          value={billingBlocked.length}
          icon={Ban}
          tone={billingBlocked.length > 0 ? "danger" : "default"}
        />
        <KpiCard
          label="Available Approved Stock"
          value={totalApproved}
          icon={ShieldCheck}
          tone={totalApproved > 0 ? "success" : "default"}
        />
      </div>

      {/* Zoho Sync KPIs */}
      {zohoSyncQueue.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <KpiCard
            label="Zoho Queued"
            value={zohoStats.queued}
            icon={Clock}
            tone={zohoStats.queued > 0 ? "warning" : "default"}
          />
          <KpiCard
            label="Zoho Syncing"
            value={zohoStats.syncing}
            icon={Loader2}
            tone={zohoStats.syncing > 0 ? "warning" : "default"}
          />
          <KpiCard
            label="Zoho Synced"
            value={zohoStats.synced}
            icon={CheckCircle2}
            tone="success"
          />
          <KpiCard
            label="Zoho Failed"
            value={zohoStats.failed}
            icon={XCircle}
            tone={zohoStats.failed > 0 ? "danger" : "default"}
          />
        </div>
      )}

      {/* Draft Invoices Pending Confirmation */}
      {draftInvoices.length > 0 && (
        <Card className="p-5 mb-6 border-amber-500/30 bg-amber-500/5">
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle className="h-5 w-5 text-amber-600" />
            <h2 className="text-base font-semibold text-amber-700">
              Pending Confirmation — {stats.draftCount} draft invoice
              {stats.draftCount !== 1 ? "s" : ""}
            </h2>
          </div>
          <p className="text-xs text-muted-foreground mb-3">
            Confirm to deduct from QA-approved stock. Cancel to discard.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="text-left py-2 px-3">Product</th>
                  <th className="text-left py-2 px-3">Batch</th>
                  <th className="text-right py-2 px-3">Quantity</th>
                  <th className="text-right py-2 px-3">Total</th>
                  <th className="text-left py-2 px-3">Customer</th>
                  <th className="text-left py-2 px-3">Reference</th>
                  <th className="text-left py-2 px-3">Created</th>
                  {isAccounts && <th className="text-right py-2 px-3">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {draftInvoices.map((inv: any) => (
                  <tr key={inv.id} className="border-b last:border-0 hover:bg-amber-500/5">
                    <td className="py-2.5 px-3 font-medium">{inv.products?.name ?? "—"}</td>
                    <td className="py-2.5 px-3">
                      {inv.batch_number ? (
                        <span className="text-xs font-mono bg-secondary px-1.5 py-0.5 rounded">
                          {inv.batch_number}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums font-semibold">
                      {inv.quantity}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-sm">
                      {inv.total_amount > 0
                        ? `₹${Number(inv.total_amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`
                        : "—"}
                    </td>
                    <td className="py-2.5 px-3 text-sm text-muted-foreground">
                      {inv.customer_name ?? "—"}
                    </td>
                    <td className="py-2.5 px-3 text-sm text-muted-foreground">
                      {inv.reference_no ?? "—"}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-muted-foreground">
                      {new Date(inv.created_at).toLocaleDateString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    {isAccounts && (
                      <td className="py-2.5 px-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            size="sm"
                            className="h-7 text-xs gap-1 bg-green-600 hover:bg-green-700"
                            disabled={confirmInvoice.isPending}
                            onClick={() => handleConfirm(inv.id)}
                          >
                            {confirmInvoice.isPending ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3 w-3" />
                            )}
                            Confirm
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs gap-1 text-red-600 border-red-200 hover:bg-red-50"
                            disabled={cancelInvoice.isPending}
                            onClick={() => setCancelTarget(inv.id)}
                          >
                            <XCircle className="h-3 w-3" />
                            Cancel
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Cancel Confirmation */}
      {cancelTarget && (
        <Card className="p-4 mb-6 border-red-500/30 bg-red-500/5">
          <div className="flex items-center gap-2 mb-2">
            <XCircle className="h-4 w-4 text-red-500" />
            <span className="text-sm font-semibold text-red-600">Cancel Invoice</span>
          </div>
          <p className="text-xs text-muted-foreground mb-2">
            If confirmed, stock will be restored. This cannot be undone.
          </p>
          <div className="flex items-end gap-3">
            <div className="flex-1">
              <Label className="text-xs">Reason (optional)</Label>
              <Input
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Reason for cancellation"
                className="h-8 text-xs"
              />
            </div>
            <Button
              size="sm"
              variant="destructive"
              className="h-8 text-xs"
              disabled={cancelInvoice.isPending}
              onClick={() => handleCancel(cancelTarget)}
            >
              {cancelInvoice.isPending && <Loader2 className="h-3 w-3 animate-spin mr-1" />}
              Confirm Cancel
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              onClick={() => {
                setCancelTarget(null);
                setCancelReason("");
              }}
            >
              Close
            </Button>
          </div>
        </Card>
      )}

      {/* Approved Stock for Billing */}
      {billingQueue.length > 0 && (
        <Card className="p-5 mb-6 border-green-500/20">
          <div className="flex items-center gap-2 mb-4">
            <ShieldCheck className="h-5 w-5 text-green-600" />
            <h2 className="text-base font-semibold text-green-700">
              QA-Approved Stock — Available for Billing
            </h2>
            <Badge variant="outline" className="bg-green-500/10 text-green-600 border-green-200">
              {billingQueue.length} batch{billingQueue.length !== 1 ? "es" : ""}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mb-3">
            Only these quantities can be invoiced. Failed/rejected batches are excluded.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="text-left py-2 px-3">Product</th>
                  <th className="text-left py-2 px-3">Batch</th>
                  <th className="text-right py-2 px-3">Approved Qty</th>
                  <th className="text-right py-2 px-3">Billed Qty</th>
                  <th className="text-right py-2 px-3 font-semibold">Available</th>
                </tr>
              </thead>
              <tbody>
                {billingQueue.map((item: any) => (
                  <tr key={item.finished_goods_id} className="border-b last:border-0 hover:bg-green-500/5">
                    <td className="py-2.5 px-3 font-medium">{item.product_name}</td>
                    <td className="py-2.5 px-3">
                      <span className="text-xs font-mono bg-secondary px-1.5 py-0.5 rounded">
                        {item.batch_number ?? "—"}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-sm text-green-600">
                      {item.approved_qty}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-sm text-amber-600">
                      {item.billed_qty}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-green-700">
                      {item.available_qty}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Billing Blocked */}
      {billingBlocked.length > 0 && (
        <Card className="p-5 mb-6 border-red-500/20">
          <div className="flex items-center gap-2 mb-3">
            <Ban className="h-5 w-5 text-red-500" />
            <h2 className="text-base font-semibold text-red-600">
              Billing Blocked
            </h2>
            <Badge variant="outline" className="bg-red-500/10 text-red-600 border-red-200">
              {billingBlocked.length} item{billingBlocked.length !== 1 ? "s" : ""}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mb-3">
            These finished goods cannot be invoiced.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="text-left py-2 px-3">Product</th>
                  <th className="text-left py-2 px-3">Batch</th>
                  <th className="text-right py-2 px-3">Quantity</th>
                  <th className="text-center py-2 px-3">QA Status</th>
                  <th className="text-left py-2 px-3">Block Reason</th>
                </tr>
              </thead>
              <tbody>
                {billingBlocked.map((item: any) => (
                  <tr key={item.finished_goods_id} className="border-b last:border-0 hover:bg-red-500/5">
                    <td className="py-2.5 px-3 font-medium">{item.product_name}</td>
                    <td className="py-2.5 px-3">
                      <span className="text-xs font-mono bg-secondary px-1.5 py-0.5 rounded">
                        {item.batch_number ?? "—"}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{item.quantity}</td>
                    <td className="py-2.5 px-3 text-center">
                      <Badge
                        variant="outline"
                        className={`text-xs ${
                          item.qa_status === "pending"
                            ? "bg-amber-500/10 text-amber-600 border-amber-200"
                            : item.qa_status === "rejected"
                              ? "bg-red-500/10 text-red-600 border-red-200"
                              : "bg-blue-500/10 text-blue-600 border-blue-200"
                        }`}
                      >
                        {item.qa_status}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-3 text-xs text-red-600">{item.block_reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Customer Fulfillment Stats */}
      {fulfillmentSummary.length > 0 && (
        <Card className="p-5 mb-6 border-blue-500/20">
          <div className="flex items-center gap-2 mb-4">
            <Truck className="h-5 w-5 text-blue-600" />
            <h2 className="text-base font-semibold text-blue-700">
              Customer Fulfillment
            </h2>
            <Badge variant="outline" className="bg-blue-500/10 text-blue-600 border-blue-200">
              {fulfillmentStats.total} requirement{fulfillmentStats.total !== 1 ? "s" : ""}
            </Badge>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
            <div className="bg-blue-50 rounded-lg p-3 text-center">
              <div className="text-2xl font-bold text-blue-600">{fulfillmentStats.totalRequired}</div>
              <div className="text-xs text-gray-500">Total Required</div>
            </div>
            <div className="bg-green-50 rounded-lg p-3 text-center">
              <div className="text-2xl font-bold text-green-600">{fulfillmentStats.totalFulfilled}</div>
              <div className="text-xs text-gray-500">Total Fulfilled</div>
            </div>
            <div className="bg-orange-50 rounded-lg p-3 text-center">
              <div className="text-2xl font-bold text-orange-600">{fulfillmentStats.partiallyFulfilled}</div>
              <div className="text-xs text-gray-500">Partially Fulfilled</div>
            </div>
            <div className="bg-emerald-50 rounded-lg p-3 text-center">
              <div className="text-2xl font-bold text-emerald-600">{fulfillmentStats.fullyFulfilled}</div>
              <div className="text-xs text-gray-500">Fully Fulfilled</div>
            </div>
          </div>
          {fulfillmentSummary.filter((r: any) => r.remaining_qty > 0 && r.status !== 'fulfilled').length > 0 && (
            <div className="overflow-x-auto">
              <h3 className="text-sm font-medium text-gray-600 mb-2">Pending Fulfillment</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th className="text-left py-2 px-3">Customer</th>
                    <th className="text-left py-2 px-3">Product</th>
                    <th className="text-right py-2 px-3">Required</th>
                    <th className="text-right py-2 px-3">Fulfilled</th>
                    <th className="text-right py-2 px-3">Remaining</th>
                    <th className="text-center py-2 px-3">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {fulfillmentSummary
                    .filter((r: any) => r.remaining_qty > 0 && r.status !== 'fulfilled')
                    .slice(0, 10)
                    .map((req: any) => (
                      <tr key={req.requirement_id} className="border-b last:border-0 hover:bg-blue-500/5">
                        <td className="py-2.5 px-3 text-xs font-medium">{req.customer_name}</td>
                        <td className="py-2.5 px-3 text-xs">{req.product_name}</td>
                        <td className="py-2.5 px-3 text-right text-xs">{req.required_qty}</td>
                        <td className="py-2.5 px-3 text-right text-xs">{req.fulfilled_qty}</td>
                        <td className="py-2.5 px-3 text-right text-xs font-medium text-red-600">{req.remaining_qty}</td>
                        <td className="py-2.5 px-3 text-center">
                          <Badge variant="outline" className={`text-xs ${
                            req.status === 'partially_fulfilled'
                              ? 'bg-blue-500/10 text-blue-600 border-blue-200'
                              : 'bg-yellow-500/10 text-yellow-600 border-yellow-200'
                          }`}>
                            {req.status === 'partially_fulfilled' ? 'Partial' : 'Pending'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Zoho Sync Action Section */}
      {zohoSyncQueue.length > 0 && zohoStats.failed > 0 && (
        <Card className="p-5 mb-6 border-red-500/20 bg-red-500/5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <XCircle className="h-5 w-5 text-red-500" />
              <h2 className="text-base font-semibold text-red-600">
                Zoho Sync Failed — {zohoStats.failed} invoice{zohoStats.failed !== 1 ? "s" : ""}
              </h2>
            </div>
            <Link to="/zoho-integration">
              <Badge variant="outline" className="bg-red-100 text-red-700 cursor-pointer hover:bg-red-200">
                Fix in Settings →
              </Badge>
            </Link>
          </div>
          <p className="text-xs text-muted-foreground mb-3">
            Failed invoices could not sync to Zoho Books. Check credentials and retry.
          </p>
        </Card>
      )}

      {/* Navigation Links */}
      <div className="grid md:grid-cols-2 gap-6 mb-6">
        <Link to="/sales">
          <Card className="p-6 glass hover:border-primary/40 transition-colors cursor-pointer">
            <div className="flex items-center gap-4">
              <div className="h-12 w-12 rounded-xl bg-primary/10 grid place-items-center">
                <Receipt className="h-6 w-6 text-primary" />
              </div>
              <div>
                <h3 className="font-semibold">Invoices</h3>
                <p className="text-sm text-muted-foreground">
                  {stats.confirmedCount} confirmed | {stats.draftCount} draft
                  {stats.draftCount !== 1 ? "s" : ""}
                </p>
              </div>
            </div>
          </Card>
        </Link>

        <Link to="/purchase-requests">
          <Card className="p-6 glass hover:border-primary/40 transition-colors cursor-pointer">
            <div className="flex items-center gap-4">
              <div className="h-12 w-12 rounded-xl bg-primary/10 grid place-items-center">
                <ShoppingCart className="h-6 w-6 text-primary" />
              </div>
              <div>
                <h3 className="font-semibold">Purchase Requests</h3>
                <p className="text-sm text-muted-foreground">
                  {stats.pendingPayments} pending payments
                </p>
              </div>
            </div>
          </Card>
        </Link>
      </div>

      {salesLoading && (
        <div className="flex justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      )}

      {sales.length > 0 && (
        <Card className="p-5 mt-6">
          <h2 className="text-base font-semibold mb-4">
            {isToday ? "Today's" : "Selected Date's"} Invoices
          </h2>
          <div className="space-y-3">
            {sales.slice(0, 10).map((sale: any) => {
              const status = sale.status ?? "confirmed";
              return (
                <div
                  key={sale.id}
                  className={`flex items-center justify-between p-3 rounded-lg ${
                    status === "cancelled"
                      ? "bg-red-500/5 opacity-50"
                      : status === "draft"
                        ? "bg-amber-500/5"
                        : "bg-secondary/30"
                  }`}
                >
                  <div>
                    <p className="text-sm font-medium">{sale.products?.name ?? "Product"}</p>
                    <p className="text-xs text-muted-foreground">
                      Qty: {sale.quantity}
                      {sale.batch_number ? ` | Batch: ${sale.batch_number}` : ""}
                      {sale.reference_no ? ` | ${sale.reference_no}` : ""}
                      {sale.total_amount > 0
                        ? ` | ₹${Number(sale.total_amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {status === "draft" && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 font-medium">
                        Draft
                      </span>
                    )}
                    {status === "cancelled" && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-red-500/10 text-red-500 font-medium">
                        Cancelled
                      </span>
                    )}
                    {status === "confirmed" && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-green-500/10 text-green-500">
                        Confirmed
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </AppShell>
  );
}
