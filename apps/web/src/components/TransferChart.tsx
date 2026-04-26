import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { TransferStatBucket } from "@fub-isa/shared/types";
import { formatBucket } from "../lib/dates.js";

interface Props {
  rows: TransferStatBucket[];
  granularity: "hour" | "day";
}

const PALETTE = [
  "#10b981",
  "#3b82f6",
  "#a855f7",
  "#f97316",
  "#ef4444",
  "#eab308",
  "#06b6d4",
  "#ec4899",
  "#84cc16",
];

export function TransferChart({ rows, granularity }: Props) {
  const { data, isaList } = useMemo(() => transformRows(rows), [rows]);

  if (data.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-xl border border-slate-800 bg-slate-900/60 text-sm text-slate-500">
        No data for the selected range.
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
      <ResponsiveContainer width="100%" height={320}>
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
          <XAxis
            dataKey="bucket"
            stroke="#94a3b8"
            tickFormatter={(v: string) => formatBucket(v, granularity)}
            tick={{ fontSize: 11 }}
          />
          <YAxis stroke="#94a3b8" allowDecimals={false} tick={{ fontSize: 11 }} />
          <Tooltip
            contentStyle={{
              backgroundColor: "#0f172a",
              border: "1px solid #1e293b",
              borderRadius: 8,
            }}
            labelFormatter={(v: string) => formatBucket(v, granularity)}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {isaList.map((isa, idx) => (
            <Bar
              key={isa.key}
              dataKey={isa.key}
              name={isa.label}
              stackId="isa"
              fill={PALETTE[idx % PALETTE.length]}
              radius={idx === isaList.length - 1 ? [4, 4, 0, 0] : 0}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function transformRows(rows: TransferStatBucket[]): {
  data: Array<Record<string, string | number>>;
  isaList: Array<{ key: string; label: string }>;
} {
  const buckets = new Map<string, Record<string, string | number>>();
  const isaMap = new Map<string, string>();

  for (const r of rows) {
    const key = String(r.isa_user_id ?? "unassigned");
    const label = r.isa_name ?? `User #${r.isa_user_id ?? "?"}`;
    isaMap.set(key, label);

    const existing = buckets.get(r.bucket) ?? { bucket: r.bucket };
    existing[key] = ((existing[key] as number | undefined) ?? 0) + r.count;
    buckets.set(r.bucket, existing);
  }

  const data = Array.from(buckets.values()).sort((a, b) =>
    String(a.bucket).localeCompare(String(b.bucket)),
  );
  const isaList = Array.from(isaMap.entries()).map(([key, label]) => ({
    key,
    label,
  }));
  return { data, isaList };
}
