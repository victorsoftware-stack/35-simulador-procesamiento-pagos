"use client";

import { AlertTriangle, CheckCircle2, Clock, XCircle } from "lucide-react";
import type { NetworkTraceStep } from "@/db/schema";

export function NetworkTraceVisualizer({
  steps,
  title,
}: {
  steps: NetworkTraceStep[];
  title?: string;
}) {
  if (!steps || steps.length === 0) return null;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-900/60">
      {title && (
        <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {title}
        </h4>
      )}
      <div className="space-y-2.5">
        {steps.map((step, idx) => {
          const Icon =
            step.status === "ok"
              ? CheckCircle2
              : step.status === "warn"
                ? AlertTriangle
                : XCircle;
          const color =
            step.status === "ok"
              ? "text-emerald-600 dark:text-emerald-400"
              : step.status === "warn"
                ? "text-amber-600 dark:text-amber-400"
                : "text-rose-600 dark:text-rose-400";

          return (
            <div
              key={`${step.hop}-${idx}`}
              className="flex items-start justify-between gap-3 rounded-lg border border-slate-200/80 bg-white p-3 text-xs shadow-2xs dark:border-slate-800 dark:bg-slate-950/70"
            >
              <div className="flex items-start gap-2.5">
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${color}`} />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {step.hop}
                    </span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {step.code}
                    </span>
                  </div>
                  <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                    {step.detail}
                  </p>
                </div>
              </div>
              <div className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                <Clock className="h-3 w-3" />
                {step.latencyMs}ms
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
