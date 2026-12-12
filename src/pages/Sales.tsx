import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { todayISO } from "@/lib/format";
import { AppShell } from "@/components/AppShell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useProducts } from "@/hooks/useProduction";
import { useAccessories } from "@/hooks/useInventory";
import { useSales, useConfirmInvoice, useCancelInvoice, useBillingQueue, useBillingBlocked } from "@/hooks/useSales";
import { useBranch } from "@/hooks/useBranch";
import { useRole } from "@/hooks/useRole";
import { useZohoPushInvoice, useZohoRetrySync } from "@/hooks/useZoho";
import { supabase } from "@/integrations/supabase/client";
import { PageTitle } from "@/components/PageTitle";
import { useNavigate } from "@tanstack/react-query";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { useNavigate as useNavigateHook } from "react-router-dom";

type SubProductRow = {
  id: string;
  product_id: string;
  name: string;
  code: string | null;
};

type BatchSelection = {
  finished_goods_id: string;
  batch_number: string | null;
  product_name: string;
  branch_name: string;
  available_qty: number;
  produced_qty: number;
  billed_qty: number;
  allocated_qty: number; // user-entered allocation for this line
};

export default function SalesPage() {
  const { branchId, branches } = useBranch();
  const { data: products = [] } = useProducts();
  const { data: accessories = [] } = useAccessories();
  const { data: subProducts = [] } = useQuery({
    queryKey: ["sub_products"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("sub_products")
        .select("*")
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data as SubProductRow[];
    },
  });

  const [filterCategory, setFilterCategory] = useState<"products" | "accessories">("products");
  const [filterDate, setFilterDate] = useState("");
  const [filterProductId, setFilterProductId] = useState("");
  const [filterSubProductId, setFilterSubProductId] = useState("");
  const [filterAccessoryId, setFilterAccessoryId] = useState("");
  const [filterStatus, setFilterStatus] = useState<string>("all");

  const filterTargetId = useMemo(() => {
    if (filterCategory === "products") return filterSubProductId || filterProductId;
    return filterAccessoryId;
  }, [filterCategory, filterProductId, filterSubProductId, filterAccessoryId]);

  const filteredSubs = useMemo(
    () => (filterProductId ? subProducts.filter((s) => s.product_id === filterProductId) : []),
    [filterProductId, subProducts],
  );

  const { data: sales = [] } = useSales({
    date: filterDate || undefined,
    productId: filterTargetId || undefined,
    limit: 200,
  });

  const filteredSales = useMemo(() => {
    if (filterStatus === "all") return sales;
    return sales.filter((s) => (s.status ?? "confirmed") === filterStatus);
  }, [sales, filterStatus]);

  const confirmInvoice = useConfirmInvoice();
  const cancelInvoice = useCancelInvoice();
  const zohoPush = useZohoPushInvoice();
  const zohoRetry = useZohoRetrySync();
  const { role } = useRole();
  const navigate = useNavigate();

  const [category, setCategory] = useState<"products" | "accessories">("products");
  const [selectedBatches, setSelectedBatches] = useState<BatchSelection[]>([]);
  const [batchQuantities, setBatchQuantities] = useState<Record<string, number>>({});
  const [unitPrice, setUnitPrice] = useState("");
  const [taxRate, setTaxRate] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [referenceNo, setReferenceNo] = useState("");
  const [orderedQty, setOrderedQty] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [cancelTarget, setCancelTarget] = useState<string | null>(null);

  const branchName = branches.find((b) => b.id === branchId)?.name ?? "Current Branch";
  const isAccounts = role?.role === "accounts";
  const isManager = role?.role === "manager";
  const canRecordSale = isAccounts;

  // Billing queue - billable finished goods
  const { data: billingQueue = [], isLoading: queueLoading } = useBillingQueue();

  // Billing blocked - non-billable finished goods
  const { data: billingBlocked = [], isLoading: blockedLoading } = useBillingBlocked();

  // Approved stock per product (for reference)
  const { data: allApprovedStock = [] } = useQuery({
    queryKey: ["approved_stock_all", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data } = await (supabase as any)
        .from("approved_stock")
        .select("product_id, quantity, products!inner(name)")
        .eq("branch_id", branchId);
      const rows = (data ?? []) as {
        product_id: string;
        quantity: number;
        products: { name: string };
      }[];
      const grouped = new Map<string, { name: string; qty: number }>();
      for (const r of rows) {
        const existing = grouped.get(r.product_id);
        if (existing) existing.qty += r.quantity;
        else grouped.set(r.product_id, { name: r.products.name, qty: r.quantity });
      }
      return Array.from(grouped.entries()).map(([product_id, v]) => ({
        product_id,
        name: v.name,
        approved_qty: v.qty,
      }));
    },
  });

  // Compute available batches per finished_goods_id from billing queue
  const availableBatches = useMemo(() => {
    const map = new Map<string, BatchSelection[]>();
    for (const b of billingQueue) {
      const existing = map.get(b.finished_goods_id) || [];
      existing.push({
        finished_goods_id: b.finished_goods_id,
        batch_number: b.batch_number,
        product_name: b.product_name,
        branch_name: branchName,
        available_qty: b.available_qty,
        produced_qty: b.produced_qty,
        billed_qty: b.billed_qty,
        allocated_qty: 0, // initialized; user sets per-line
      });
      map.set(b.finished_goods_id, existing);
    }
    return map;
  }, [billingQueue, branchId, branchName]);

  // Compute total allocated qty across selected batches
  const total allocatedQty = useMemo(() => {
    return selectedBatches.reduce((sum, b) => sum + (batchQuantities[b.finished_goods_id] || 0), 0);
  }, [selectedBatches, batchQuantities]);

  // Watch: prevent duplicate finished_goods_id in selections
  const hasDuplicate = useMemo(() => {
    const ids = selectedBatches.map((b) => b.finished_goods_id);
    return ids.length !== new Set(ids).size;
  }, [selectedBatches]);

  // Handle batch selection toggle
  const handleBatchToggle = (batch: BatchSelection) => {
    const id = batch.finished_goods_id;
    // If already selected, deselect; otherwise add
    const alreadySelected = selectedBatches.some((b) => b.finished_goods_id === id);
    if (alreadySelected) {
      setSelectedBatches(selectedBatches.filter((b) => b.finished_goods_id !== id));
      setBatchQuantities((prev) => {
        const newPrev = { ...prev };
        delete newPrev[id];
        return newPrev;
      });
    } else {
      // Prevent duplicates
      if (hasDuplicate) {
        toast.error("Duplicate batch selection within a line is not allowed");
        return;
      }
      setSelectedBatches([...selectedBatches, batch]);
      setBatchQuantities((prev) => ({ ...prev, [id]: 0 }));
    }
  };

  // Handle quantity change for a specific batch
  const handleQuantityChange = (finishedGoodsId: string, value: string) => {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return;
    // Check against available quantity
    const batch = availableBatches.get(finishedGoodsId)?.[0];
    if (batch && num > batch.available_qty) {
      toast.error(`Quantity exceeds available approved stock: ${batch.available_qty}`);
      setBatchQuantities((prev) => ({ ...prev, [finishedGoodsId]: batch.available_qty }));
      return;
    }
    setBatchQuantities((prev) => ({ ...prev, [finishedGoodsId]: num }));
  };

  // Handle create draft submission - calls create_bigfox_sales_order RPC
  // Handle create draft submission - calls create_bigfox_sales_order RPC
  const handleCreateDraft = async (e: React.FormEvent) => {
    e.preventDefault();

    // Validate: must have selected batches
    if (selectedBatches.length === 0) {
      return toast.error("Select at least one finished-goods batch");
    }

    // Validate: no duplicates
    if (hasDuplicate) {
      return toast.error("Duplicate batch selection within a line is not allowed");
    }

    // Compute total allocated quantity across all selected batches
    const totalAllocated = selectedBatches.reduce((sum, b) => sum + (batchQuantities[b.finished_goods_id] || 0), 0);

    // Use the customer-entered ordered quantity (single source of truth).
    // Does NOT come from sum of batch available_qty — that would conflate stock availability
    // with the customer's order requirement.
    const orderedQtyInput = Number(orderedQty);

    // Validate: ordered quantity must be a positive integer
    if (!Number.isInteger(orderedQtyInput) || orderedQtyInput <= 0) {
      return toast.error("Ordered quantity must be a positive integer");
    }
    const orderedQty = orderedQtyInput;

    // Validate: total allocated quantity must exactly equal ordered quantity
    if (totalAllocated === 0) {
      return toast.error("Total allocated quantity must be greater than zero");
    }
    if (totalAllocated !== orderedQty) {
      return toast.error(`Allocated quantity (${totalAllocated}) must exactly equal ordered quantity (${orderedQty})`);
    }

    // Build the p_lines JSONB array per the DRAFT SQL format.
    // Expected: [ { product_id, sub_product_id, ordered_qty, batches: [ { finished_goods_id, allocated_qty }, ... ] } ]
    // The DRAFT SQL will enforce: SUM(allocated_qty) = ordered_qty
    
    // Use the product from the first selected batch
    const firstBatch = availableBatches.get(selectedBatches[0].finished_goods_id)?.[0];
    const productId = firstBatch?.product_id || selectedBatches[0].finished_goods_id;

    // Build batches array: each entry has finished_goods_id and allocated_qty
    const batchesArray = selectedBatches.map((b) => ({
      finished_goods_id: b.finished_goods_id,
      allocated_qty: batchQuantities[b.finished_goods_id] || 0,
    }));

    // Build the line payload as a JavaScript array (not JSON.stringify) for JSONB RPC argument
    const linePayload = [
      {
        product_id: productId,
        sub_product_id: "",
        ordered_qty: orderedQty,
        batches: batchesArray,
      },
    ];

    try {
      // Call the create_bigfox_sales_order RPC with p_lines as direct JavaScript array
      const { data, error } = await (supabase as any).rpc("create_bigfox_sales_order", {
        p_branch_id: branchId,
        p_customer_id: null,
        p_customer_name: customerName || undefined,
        p_customer_gstin: "",
        p_so_number: referenceNo || `SO-${Date.now()}`,
        p_order_date: new Date().toISOString().split("T")[0],
        p_notes: "Multiple finished-goods batch selection - Phase 1B",
        p_extracted_payload: JSON.stringify({ source: "phase1b_frontend", batches_count: selectedBatches.length }),
        p_lines: linePayload,
      });

      if (error) throw error;
      toast.success(`Draft sales order created with ${selectedBatches.length} batch allocations`);
      setSelectedBatches([]);
      setBatchQuantities({});
      setUnitPrice("");
      setTaxRate("");
      setCustomerName("");
      setReferenceNo("");
      navigate("/sales", { replace: true });
    } catch (e: any) {
      toast.error(e?.message ?? "Failed to create draft sales order");
    }
  };

  // Status badge component
  const statusBadge = (status: string | null) => {
    const s = status ?? "confirmed";
    if (s === "draft")
      return (
        <span className="text-xs px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 font-medium">
          Draft
        </span>
      );
    if (s === "cancelled")
      return (
        <span className="text-xs px-2 py-0.5 rounded-full bg-red-500/10 text-red-500 font-medium">
          Cancelled
        </span>
      );
    return (
      <span className="text-xs px-2 py-0.5 rounded-full bg-green-500/10 text-green-600 font-medium">
        Confirmed
      </span>
    );
  };

  // Calculate totals
  const calcSubtotal = useMemo(() => {
    return 0;
  }, []);

  const calcTax = useMemo(() => 0, [calcSubtotal, taxRate]);
  const calcTotal = useMemo(() => calcSubtotal + calcTax, [calcSubtotal, taxRate]);

  return (
    <AppShell>
      <div className="flex items-center gap-3 mb-6">
        <div className="h-10 w-10 grid place-items-center rounded-lg bg-primary/15 text-primary">
          <ShoppingCart className="h-5 w-5" />
        </div>
        <div>
          <PageTitle>
            Sales <span className="text-gradient">Record</span>
          </PageTitle>
          <p className="text-sm text-muted-foreground">
            {canRecordSale ? `Create invoices for ${branchName}` : `Sales status for ${branchName}`}
          </p>
        </div>
      </div>

      {/* KPI Summary Bar */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <Card className="p-3 border-green-500/20">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-green-600" />
            <span className="text-xs text-muted-foreground">Ready for Billing</span>
          </div>
          <p className="text-xl font-bold text-green-700 tabular-nums mt-1">{billingQueue.reduce((sum, b) => sum + b.available_qty, 0)}</p>
        </Card>
        <Card className="p-3 border-amber-500/20">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-amber-600" />
            <span className="text-xs text-muted-foreground">Draft Invoices</span>
          </div>
          <p className="text-xl font-bold text-amber-600 tabular-nums mt-1">{filteredSales.filter((s) => (s.status ?? "confirmed") === "draft").length}</p>
        </Card>
        <Card className="p-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-green-600" />
            <span className="text-xs text-muted-foreground">Confirmed</span>
          </div>
          <p className="text-xl font-bold tabular-nums mt-1">
            {filteredSales.filter((s) => s.status === "confirmed").length}
          </p>
        </Card>
        <Card className="p-3">
          <div className="flex items-center gap-2">
            <XCircle className="h-4 w-4 text-red-500" />
            <span className="text-xs text-muted-foreground">Cancelled</span>
          </div>
          <p className="text-xl font-bold tabular-nums mt-1">
            {filteredSales.filter((s) => s.status === "cancelled").length}
          </p>
        </Card>
      </div>

      {/* Billing Queue with Multiple Batch Selection */}
      {billingQueue.length > 0 && (
        <Card className="p-5 mb-6 border-green-500/20">
          <div className="flex items-center gap-2 mb-3">
            <Package className="h-5 w-5 text-green-600" />
            <h2 className="text-base font-semibold text-green-700">
              Multiple Batch Selection
            </h2>
            <Badge variant="outline" className="bg-green-500/10 text-green-600 border-green-200">
              {billingQueue.length} batch{billingQueue.length !== 1 ? "es" : ""} available
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mb-3">
            Select one or more finished-goods batches per Sales Order line. 
            Allocated quantities must sum to the line's ordered quantity.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="text-left py-2 px-3">Product</th>
                  <th className="text-left py-2 px-3">Batch</th>
                  <th className="text-left py-2 px-3">Available</th>
                  <th className="text-right py-2 px-3">Qty</th>
                  <th className="text-left py-2 px-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {billingQueue.map((item) => (
                  <tr
                    key={item.finished_goods_id}
                    className={`border-b last:border-0 hover:bg-green-500/5 ${
                      selectedBatches.some((s) => s.finished_goods_id === item.finished_goods_id)
                        ? "bg-green-500/10"
                        : ""
                    }`}
                  >
                    <td className="py-2.5 px-3">
                      <span className="font-medium">{item.product_name}</span>
                      {item.product_code && (
                        <span className="ml-1 text-xs text-muted-foreground">({item.product_code})</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="text-xs font-mono bg-secondary px-1.5 py-0.5 rounded">
                        {item.batch_number ?? "—"}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-xs">
                      {item.available_qty}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant=
                            {selectedBatches.some((s) => s.finished_goods_id === item.finished_goods_id)
                              ? "default"
                              : "outline"}
                          className="h-7 text-xs gap-1"
                          onClick={() => handleBatchToggle(item)}
                        >
                          {selectedBatches.some((s) => s.finished_goods_id === item.finished_goods_id)
                            ? "Selected"
                            : "Select"}
                        </Button>
                        {selectedBatches.some((s) => s.finished_goods_id === item.finished_goods_id) && (
                          <Input
                            type="number"
                            min="0"
                            max={item.available_qty}
                            value={batchQuantities[item.finished_goods_id] || ""}
                            onChange={(e) => handleQuantityChange(item.finished_goods_id, e.target.value)}
                            placeholder="qty"
                            className="h-7 text-xs w-20"
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Selected batches summary */}
          {selectedBatches.length > 0 && (
            <Card className="p-4 mb-4 border-blue-500/20">
              <h3 className="text-sm font-medium text-blue-600 mb-2">
                Selected Batches ({selectedBatches.length})
              </h3>
              <div className="space-y-2">
                {selectedBatches.map((batch) => {
                  const allocated = batchQuantities[batch.finished_goods_id] || 0;
                  const available = availableBatches.get(batch.finished_goods_id)?.[0]?.available_qty || 0;
                  return (
                    <div key={batch.finished_goods_id} className="flex items-center justify-between">
                      <span className="font-medium">
                        {batch.product_name} ( {batch.batch_number ?? "—"} )
                      </span>
                      <div className="text-right">
                        <span className="text-sm text-muted-foreground">Allocated:</span>
                        <span className="font-semibold text-green-600">
                          {allocated}
                        </span> / {available}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="mt-2 pt-2 border-t">
                <span className="font-semibold">Total Allocated: {allocatedQty}</span>
              </div>
            </Card>
          )}

          {/* Call to action */}
          {canRecordSale && selectedBatches.length > 0 && (
            <Button
              type="button"
              onClick={() => {
                // Handle create draft - will be called via form submit
                // or directly when user clicks the Create Draft Invoice button
                toast.info(
                  `${selectedBatches.length} batch${selectedBatches.length !== 1 ? "s" : ""} selected. ` +
                  `Total allocated: ${allocatedQty}. ` +
                  "Submit to create draft sales order."
                );
              }}
              className="w-full mt-3"
            >
              Create Draft Invoice ({selectedBatches.length} batches, total allocated: {allocatedQty})
            </Button>
          )}

          {billingQueue.length === 0 && !queueLoading && (
            <p className="text-xs text-amber-600 bg-amber-500/10 rounded-md px-3 py-2 text-center">
              No billable stock available. Complete production and pass QA first.
            </p>
          )}
        </Card>
      )}

      {/* Billing Blocked */}
      {billingBlocked.length > 0 && (
        <Card className="p-5 mb-6 border-red-500/20">
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle className="h-5 w-5 text-red-500" />
            <h2 className="text-base font-semibold text-red-600">
              Billing Blocked
            </h2>
            <Badge variant="outline" className="bg-red-500/10 text-red-600 border-red-200">
              {billingBlocked.length} item{billingBlocked.length !== 1 ? "s" : ""}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mb-3">
            These finished goods cannot be invoiced. Resolve the issue to make them billable.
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
                {billingBlocked.map((item) => (
                  <tr key={item.finished_goods_id} className="border-b last:border-0 hover:bg-red-500/5">
                    <td className="py-2.5 px-3 font-medium">{item.product_name}</td>
                    <td className="py-2.5 px-3">
                      <span className="text-xs font-moni bg-secondary px-1.5 py-0.5 rounded">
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
                ))
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Create Invoice Form with Multiple Batch Support */}
      {canRecordSale && (
        <Card className="p-5 mb-6">
          <div className="flex items-center gap-2 mb-4">
            <FileText className="h-4 w-4 text-primary" />
            <h2 className="text-base font-semibold">Create Invoice</h2>
            {toast.error}
          </div>

          {selectedBatches.length > 0 && (
            <form onSubmit={handleCreateDraft} className="space-y-4">
              {/* Selected batch info */}
              <div className="bg-green-500/5 border border-green-500/20 rounded-lg p-3">
                <div className="flex items-center gap-2 mb-1">
                  <Package className="h-4 w-4 text-green-600" />
                  <span className="text-sm font-semibold text-green-700">
                    {selectedBatches.length} batches selected
                  </span>
                  <span className="text-xs font-mono bg-green-500/10 px-1.5 py-0.5 rounded text-green-700">
                    {selectedBatches.length > 1 ? "multiple" : "single"} batch
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Total allocated quantity: {allocatedQty}. 
                  Selected batches will be persisted to BIGFOX_SALES_ORDER_LINE_BATCHES.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <Label>Unit Price (�,1)</Label>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={unitPrice}
                    onChange={(e) => setUnitPrice(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <Label>Tax Rate (%</Label>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    value={taxRate}
                    onChange={(e) => setTaxRate(e.target.value)}
                    placeholder="0"
                  />
                </div>
                <div>
                  <Label>Customer Name</Label>
                  <Input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Customer name (optional)"
                  />
                </div>
                <div>
                  <Label>Ordered Quantity *</Label>
                  <Input
                    type="number"
                    min={1}
                    step={1}
                    value={orderedQty}
                    onChange={(e) => setOrderedQty(e.target.value)}
                    placeholder="Positive integer"
                  />
                </div>
              </div>

              {/* Allocated qty summary */}
              {(allocatedQty > 0 || selectedBatches.length > 0) && (
                <div className="bg-secondary/50 rounded-lg p-3">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Total Allocated Qty</span>
                    <span className="font-semibold tabular-nums">
                      {allocatedQty}
                    </span>
                  </div>
                  {allocatedQty > 0 && (
                    <p className="text-xs text-muted-foreground">
                      (Must equal ordered_qty as validated by DRAFT SQL)
                    </p>
                  )}
                </div>
              )}

              <div className="flex items-center gap-3">
                <Button
                  type="submit"
                  disabled={
                    false // handleCreateDraft handles its own disabled state
                  }
                  className="gap-1"
                >
                  <FileText className="h-4 w-4" />
                  Create Draft Invoice
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setSelectedBatches([]);
                    setBatchQuantities({});
                    setUnitPrice("");
                    setTaxRate("");
                    setCustomerName("");
                    setReferenceNo("");
                  }}
                >
                  Clear
                </Button>
              </div>
            </form>
          )}

          {billingQueue.length === 0 && !queueLoading && (
            <p className="text-xs text-amber-600 bg-amber-500/10 rounded-md px-3 py-2 text-center">
              No billable stock available. Complete production and pass QA first.
            </p>
          )}
        </Card>
      )}

      {isManager && !canRecordSale && (
        <Card className="p-5 mb-6 bg-blue-500/5 border-blue-500/20">
          <p className="text-sm text-blue-600">
            Only the Accounts team can create invoices. You can view sales status below.
          </p>
        </Card>
      )}

      {/* Cancel Confirmation Dialog */}
      {cancelTarget && (
        <Card className="p-5 mb-6 border-red-500/30 bg-red-500/5">
          <div className="flex items-center gap-2 mb-3">
            <XCircle className="h-5 w-5 text-red-500" />
            <h3 className="text-sm font-semibold text-red-600">Cancel Invoice</h3>
          </div>
          <p className="text-xs text-muted-foreground mb-3">
            If this is a confirmed invoice, the stock will be restored. This action cannot be undone.
          </p>
          <div className="flex items-end gap-3">
            <div className="flex-1">
              <Label className="text-xs">Reason (optional)</Label>
              <Input
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Reason for cancellation"
                className="h-9"
              />
            </div>
            <Button
              size="sm"
              variant="destructive"
              disabled={cancelInvoice.isPending}
              onClick={() => handleCancel(cancelTarget)}
            >
              {cancelInvoice.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : ""}
              Confirm Cancel
            </Button>
            <Button
              size="sm"
              variant="outline"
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

      {/* Invoice History */}
      <Card className="p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-semibold">Invoice History</h2>
        </div>
        <div className="flex gap-3 mb-4 flex-wrap">
          <div>
            <Label className="text-xs">Date</Label>
            <Input
              type="date"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              className="h-9"
            />
          </div>
          <div>
            <Label className="text-xs">Status</Label>
            <Select value={filterStatus} onValueChange={setFilterStatus}>
              <SelectTrigger className="h-9 w-[140px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="draft">Draft</SelectItem>
                <SelectItem value="confirmed">Confirmed</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Category</Label>
            <Select value={filterCategory} onValueChange={setFilterCategory}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="products">Products</SelectItem>
                <SelectItem value="accessories">Accessories</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {filterCategory === "products" ? (
            <>
              <div>
                <Label className="text-xs">Product</Label>
                <Select
                  value={filterProductId}
                  onValueChange={(v) => {
                    setFilterProductId(v);
                    setFilterSubProductId("");
                  }}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="All products" />
                  </SelectTrigger>
                  <SelectContent>
                    {products.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}
                      </SelectItem>
                    ))
                  </SelectContent>
                </Select>
              </div>
              {filteredSubs.length > 0 && (
                <div>
                  <Label className="text-xs">Sub Product</Label>
                  <Select value={filterSubProductId} onValueChange={setFilterSubProductId}>
                    <SelectTrigger className="h-9">
                      <SelectValue placeholder="All" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__all__">All</SelectItem>
                      {filteredSubs.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))
                    </SelectContent>
                  </Select>
                </div>
              )}
            </>
          ) : (
            <div>
              <Label className="text-xs">Accessory</Label>
              <Select value={filterAccessoryId} onValueChange={setFilterAccessoryId}>
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="All accessories" />
                </SelectTrigger>
                <SelectContent>
                  {accessories.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </Select>
            </div>
          )}
        </div>
        <div className="overflow-x-auto">
          {filteredSales.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">No invoices recorded yet</p>
          ) : (
            <table className="w-full">
              <thead>
                <tr className="border-b text-sm font-medium text-muted-foreground">
                  <th className="text-left py-3 px-2">Date</th>
                  <th className="text-left py-3 px-2">Product</th>
                  <th className="text-left py-3 px-2">Batch</th>
                  <th className="text-right py-3 px-2">Qty</th>
                  <th className="text-right py-3 px-2">Unit Price</th>
                  <th className="text-right py-3 px-2">Total</th>
                  <th className="text-left py-3 px-2">Customer</th>
                  <th className="text-left py-3 px-2">Reference</th>
                  <th className="text-center py-3 px-2">Status</th>
                  <th className="text-center py-3 px-2">Zoho</th>
                  {canRecordSale && <th className="text-right py-3 px-2">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {filteredSales.map((s) => {
                  const isDraft = (s.status ?? "confirmed") === "draft";
                  const isCancelled = s.status === "cancelled";
                  const isReversed = !!s.reversed_at;
                  return (
                    <tr key={s.id} className={`border-b last:border-0 ${isCancelled || isReversed ? "opacity-50" : ""}`}>
                      <td className="py-3 px-2 text-sm text-muted-foreground whitespace-nowrap">
                        {new Date(s.sale_date).toLocaleDateString()}
                      </td>
                      <td className="py-3 px-2 font-medium">
                        {s.products?.name ?? "—"}
                        {isReversed && (
                          <span className="ml-2 text-xs text-muted-foreground">(reversed)</span>
                        )
                      </td>
                      <td className="py-3 px-2">
                        {s.batch_number ? (
                          <span className="text-xs font-mono bg-secondary px-1.5 py-0.5 rounded">
                            {s.batch_number}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )
                      </td>
                      <td className="py-3 px-2 text-right tabular-nums font-semibold text-red-600">
                        -{s.quantity}
                      </td>
                      <td className="py-3 px-2 text-right tabular-nums text-sm">
                        {s.unit_price > 0 ? `�,1${s.unit_price.toLocaleString("en-IN")}` : "—"}
                      </td>
                      <td className="py-3 px-2 text-right tabular-nums font-semibold">
                        {s.total_amount > 0
                          ? `�,1${s.total_amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`
                          : "—"}
                      </td>
                      <td className="py-3 px-2 text-sm text-muted-foreground">
                        {s.customer_name ?? "—"}
                      </td>
                      <td className="py-3 px-2 text-sm text-muted-foreground">
                        {s.reference_no ?? "—"}
                      </td>
                      <td className="py-3 px-2 text-center">{statusBadge(s.status)}</td>
                      <td className="py-3 px-2 text-center">
                        {(() => {
                          const syncStatus = s.zoho_sync_status ?? "pending";
                          if (syncStatus === "synced") {
                            return (
                              <span className="text-xs px-2 py-0.5 rounded-full bg-green-500/10 text-green-600 font-medium inline-flex items-center gap-1">
                                <CloudUpload className="h-3 w-3" />
                                Synced
                              </span>
                            );
                          }
                          if (syncStatus === "failed") {
                            return (
                              <span className="text-xs px-2 py-0.5 rounded-full bg-red-500/10 text-red-500 font-medium inline-flex items-center gap-1">
                                <CloudOff className="h-3 w-3" />
                                Failed
                              </span>
                            );
                          }
                          return (
                            <span className="text-xs px-2 py-0.5 rounded-full bg-secondary text-muted-foreground">
                              Pending
                            </span>
                          );
                        })()}
                      </td>
                      {canRecordSale && (
                        <td className="py-3 px-2 text-right">
                          {isDraft && (
                            <div className="flex items-center justify-end gap-2">
                              <Button
                                size="sm"
                                className="h-7 text-xs gap-1 bg-green-600 hover:bg-green-700"
                                onClick={() => confirmInvoice.mutateAsync({ sale_id: s.id })}
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                Confirm
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs gap-1 text-red-600 border-red-200 hover:bg-red-50"
                                onClick={() => setCancelTarget(s.id)}
                              >
                                <XCircle className="h-3 w-3" />
                                Cancel
                              </Button>
                            </div>
                          )}
                          {isCancelled && (
                            <span className="text-xs text-muted-foreground">
                              {s.cancel_reason ? `Reason: ${s.cancel_reason}` : "—"}
                            </span>
                          )}
                          {!isDraft && !isCancelled && (s as any).zoho_sync_status !== "synced" && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs gap-1 text-blue-600 border-blue-200 hover:bg-blue-50"
                              onClick={() => zohoPush.mutateAsync({ sale_id: s.id })}
                            >
                              {zohoPush.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <CloudUpload className="h-3 w-3" />}
                              Push to Zoho
                            </Button>
                          )}
                          {!isDraft && !isCancelled && (s as any).zoho_sync_status === "failed" && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs gap-1 text-amber-600 border-amber-200 hover:bg-amber-50 ml-1"
                              onClick={() => zohoRetry.mutateAsync({ sale_id: s.id })}
                            >
                              {zohoRetry.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                              Retry
                            </Button>
                          )}
                          {(s as any).zoho_sync_status === "synced" && (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </Card>
    </AppShell>
  );
}