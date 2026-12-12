import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { PageTitle } from "@/components/PageTitle";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useProducts } from "@/hooks/useProduction";
import { useBranch } from "@/hooks/useBranch";
import { toast } from "sonner";
import { Calendar, Loader2, Calculator, Save } from "lucide-react";

type SubProduct = { id: string; product_id: string; name: string; code: string | null };
type WeeklyTargetRow = {
  id: string;
  branch_id: string | null;
  product_id: string;
  sub_product_id: string | null;
  year: number;
  week_number: number;
  week_start: string;
  week_end: string;
  target_qty: number;
  notes: string | null;
};
type MonthlyTargetRow = {
  id: string;
  product_id: string;
  sub_product_id: string | null;
  year: number;
  month: number;
  target_qty: number;
};

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// Get ISO week number from date
const getWeekNumber = (d: Date): number => {
  const date = new Date(d.getTime());
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + 3 - ((date.getDay() + 6) % 7));
  const week1 = new Date(date.getFullYear(), 0, 4);
  return 1 + Math.round(((date.getTime() - week1.getTime()) / 86400000 - 3 + ((week1.getDay() + 6) % 7)) / 7);
};

// Get week start/end dates
const getWeekDates = (year: number, weekNumber: number): { start: Date; end: Date } => {
  const jan4 = new Date(year, 0, 4);
  const startOfWeek1 = new Date(jan4.getTime() - ((jan4.getDay() + 6) % 7) * 86400000);
  const weekStart = new Date(startOfWeek1.getTime() + (weekNumber - 1) * 7 * 86400000);
  const weekEnd = new Date(weekStart.getTime() + 6 * 86400000);
  return { start: weekStart, end: weekEnd };
};

const formatDate = (d: Date) => d.toISOString().split("T")[0];

export default function WeeklyTarget() {
  const qc = useQueryClient();
  const { branchId } = useBranch();
  const { data: products = [] } = useProducts();

  const now = new Date();
  const [year, setYear] = useState<number>(now.getFullYear());
  const [weekNumber, setWeekNumber] = useState<number>(getWeekNumber(now));
  const [selectedProduct, setSelectedProduct] = useState<string>("ALL");
  const [inputTarget, setInputTarget] = useState<string>("");

  const { data: subProducts = [] } = useQuery({
    queryKey: ["sub_products", "weekly-target"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("sub_products")
        .select("id, product_id, name, code")
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data as SubProduct[];
    },
  });

  // Fetch weekly targets for selected week
  const { data: weeklyTargets = [], isLoading } = useQuery({
    queryKey: ["weekly_targets", year, weekNumber],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("weekly_targets")
        .select("*")
        .eq("year", year)
        .eq("week_number", weekNumber)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data as WeeklyTargetRow[];
    },
  });

  // Fetch monthly targets for the selected month
  const selectedMonth = useMemo(() => {
    const { start } = getWeekDates(year, weekNumber);
    return start.getMonth() + 1;
  }, [year, weekNumber]);

  const { data: monthlyTargets = [] } = useQuery({
    queryKey: ["monthly_targets", year, selectedMonth],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("monthly_targets")
        .select("*")
        .eq("year", year)
        .eq("month", selectedMonth);
      if (error) throw error;
      return data as MonthlyTargetRow[];
    },
  });

  // Upsert weekly target
  const upsertMutation = useMutation({
    mutationFn: async (input: {
      product_id: string;
      sub_product_id: string | null;
      target_qty: number;
    }) => {
      const { start, end } = getWeekDates(year, weekNumber);
      const { error } = await supabase.from("weekly_targets").upsert(
        {
          branch_id: branchId,
          product_id: input.product_id,
          sub_product_id: input.sub_product_id,
          year,
          week_number: weekNumber,
          week_start: formatDate(start),
          week_end: formatDate(end),
          target_qty: input.target_qty,
        },
        {
          onConflict:
            "branch_id,product_id,sub_product_id,year,week_number",
        }
      );
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["weekly_targets"] });
      toast.success("Weekly target saved");
    },
    onError: (e: any) => toast.error(e.message),
  });

  // Auto-calculate from monthly targets
  const autoCalculateMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc("calculate_all_weekly_targets", {
        p_year: year,
        p_month: selectedMonth,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["weekly_targets"] });
      toast.success("Weekly targets calculated from monthly");
    },
    onError: (e: any) => toast.error(e.message),
  });

  // Build product grid with targets
  const productGrid = useMemo(() => {
    const items: Array<{
      productId: string;
      productName: string;
      productCode: string | null;
      subProductId: string | null;
      subProductName: string | null;
      weeklyTarget: number;
      monthlyTarget: number;
    }> = [];

    for (const p of products) {
      // Parent product
      const wt = weeklyTargets.find(
        (t) => t.product_id === p.id && !t.sub_product_id
      );
      const mt = monthlyTargets.find(
        (t) => t.product_id === p.id && !t.sub_product_id
      );
      items.push({
        productId: p.id,
        productName: p.name,
        productCode: p.code,
        subProductId: null,
        subProductName: null,
        weeklyTarget: wt?.target_qty ?? 0,
        monthlyTarget: mt?.target_qty ?? 0,
      });

      // Sub products
      const subs = subProducts.filter((s) => s.product_id === p.id);
      for (const s of subs) {
        const swt = weeklyTargets.find(
          (t) => t.sub_product_id === s.id
        );
        const smt = monthlyTargets.find(
          (t) => t.sub_product_id === s.id
        );
        items.push({
          productId: p.id,
          productName: p.name,
          productCode: p.code,
          subProductId: s.id,
          subProductName: s.name,
          weeklyTarget: swt?.target_qty ?? 0,
          monthlyTarget: smt?.target_qty ?? 0,
        });
      }
    }

    if (selectedProduct !== "ALL") {
      return items.filter((i) => i.productId === selectedProduct);
    }
    return items;
  }, [products, subProducts, weeklyTargets, monthlyTargets, selectedProduct]);

  const handleSaveTarget = (item: (typeof productGrid)[0]) => {
    const qty = Number(inputTarget);
    if (!Number.isFinite(qty) || qty < 0) {
      toast.error("Enter a valid target");
      return;
    }
    upsertMutation.mutate({
      product_id: item.productId,
      sub_product_id: item.subProductId,
      target_qty: qty,
    });
    setInputTarget("");
  };

  const { start: weekStart, end: weekEnd } = getWeekDates(year, weekNumber);
  const totalWeeklyTarget = productGrid.reduce((s, i) => s + i.weeklyTarget, 0);
  const totalMonthlyTarget = productGrid.reduce((s, i) => s + i.monthlyTarget, 0);

  return (
    <AppShell>
      <div className="flex items-center gap-3 mb-6">
        <div className="h-10 w-10 grid place-items-center rounded-lg bg-primary/15 text-primary">
          <Calendar className="h-5 w-5" />
        </div>
        <div>
          <PageTitle>
            Weekly <span className="text-gradient">Targets</span>
          </PageTitle>
          <p className="text-sm text-muted-foreground">
            Set and manage weekly production targets
          </p>
        </div>
      </div>

      {/* Filters */}
      <Card className="p-5 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <Label>Year</Label>
            <Select
              value={year.toString()}
              onValueChange={(v) => setYear(Number(v))}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[year - 1, year, year + 1].map((y) => (
                  <SelectItem key={y} value={y.toString()}>
                    {y}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Week Number</Label>
            <Select
              value={weekNumber.toString()}
              onValueChange={(v) => setWeekNumber(Number(v))}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Array.from({ length: 52 }, (_, i) => i + 1).map((w) => {
                  const { start, end } = getWeekDates(year, w);
                  return (
                    <SelectItem key={w} value={w.toString()}>
                      Week {w} ({formatDate(start)} to {formatDate(end)})
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Product</Label>
            <Select value={selectedProduct} onValueChange={setSelectedProduct}>
              <SelectTrigger>
                <SelectValue placeholder="All products" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Products</SelectItem>
                {products.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-end">
            <Button
              onClick={() => autoCalculateMutation.mutate()}
              disabled={autoCalculateMutation.isPending}
              variant="outline"
              className="w-full"
            >
              {autoCalculateMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
              ) : (
                <Calculator className="h-4 w-4 mr-2" />
              )}
              Auto-Calculate from Monthly
            </Button>
          </div>
        </div>

        <div className="mt-4 flex items-center gap-4 text-sm text-muted-foreground">
          <span>
            Week: <Badge variant="outline">{formatDate(weekStart)}</Badge> to{" "}
            <Badge variant="outline">{formatDate(weekEnd)}</Badge>
          </span>
          <span>
            Total Weekly Target:{" "}
            <Badge variant="secondary" className="font-bold">
              {totalWeeklyTarget}
            </Badge>
          </span>
          <span>
            Monthly Target:{" "}
            <Badge variant="secondary" className="font-bold">
              {totalMonthlyTarget}
            </Badge>
          </span>
        </div>
      </Card>

      {/* Targets Grid */}
      <Card className="p-5">
        <h2 className="text-base font-semibold mb-4">
          Weekly Targets — Week {weekNumber}, {year}
        </h2>

        {isLoading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead>Sub Product</TableHead>
                  <TableHead className="text-right">Monthly Target</TableHead>
                  <TableHead className="text-right">Weekly Target</TableHead>
                  <TableHead className="text-right w-40">Set Target</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {productGrid.map((item) => {
                  const key = item.subProductId ?? item.productId;
                  return (
                    <TableRow key={key}>
                      <TableCell className="font-medium">
                        {item.productName}
                        {item.productCode && (
                          <span className="ml-2 text-xs text-muted-foreground">
                            ({item.productCode})
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        {item.subProductName ?? (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Badge variant="outline">{item.monthlyTarget}</Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Badge variant="secondary" className="font-bold">
                          {item.weeklyTarget}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Input
                            type="number"
                            min={0}
                            placeholder="Target"
                            value={inputTarget}
                            onChange={(e) => setInputTarget(e.target.value)}
                            className="w-24 text-right"
                            onKeyDown={(e) => {
                              if (e.key === "Enter") handleSaveTarget(item);
                            }}
                          />
                          <Button
                            size="sm"
                            onClick={() => handleSaveTarget(item)}
                            disabled={upsertMutation.isPending}
                          >
                            <Save className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {productGrid.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                      No products found. Add products first.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>
    </AppShell>
  );
}
