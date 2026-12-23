"use client";

import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  CreditCard,
  KeyRound,
  LayoutDashboard,
  Lock,
  ShieldCheck,
  Workflow,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders";

export default function HomePage() {
  const { t } = useApp();

  const features = [
    {
      icon: ShieldCheck,
      title: t.hero.features.f1Title,
      desc: t.hero.features.f1Desc,
      accent: "bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300",
    },
    {
      icon: Workflow,
      title: t.hero.features.f2Title,
      desc: t.hero.features.f2Desc,
      accent: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
    },
    {
      icon: KeyRound,
      title: t.hero.features.f3Title,
      desc: t.hero.features.f3Desc,
      accent: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300",
    },
    {
      icon: Lock,
      title: t.hero.features.f4Title,
      desc: t.hero.features.f4Desc,
      accent: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
    },
  ];

  const networkHops = [
    "1. Client (Luhn)",
    "2. KoraPay Gateway",
    "3. Antifraud Engine",
    "4. Acquirer",
    "5. Card Network",
    "6. Issuer / 3DS ACS",
  ];

  return (
    <div className="space-y-10 py-4">
      {/* Hero Section */}
      <section className="rounded-3xl border border-slate-200/90 bg-white/90 p-8 shadow-sm backdrop-blur-sm sm:p-12 dark:border-slate-800 dark:bg-slate-950/85">
        <div className="max-w-3xl">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-bold tracking-wide text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
            <BookOpen className="h-3.5 w-3.5" />
            {t.hero.badge}
          </span>
          <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-5xl dark:text-white">
            {t.hero.title}
          </h1>
          <p className="mt-4 text-base leading-relaxed text-slate-600 dark:text-slate-300">
            {t.hero.subtitle}
          </p>

          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href="/checkout"
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700"
            >
              <CreditCard className="h-4 w-4" />
              {t.hero.ctaCheckout}
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-bold text-slate-800 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <LayoutDashboard className="h-4 w-4" />
              {t.hero.ctaDashboard}
            </Link>
          </div>
        </div>

        {/* Visual Network Pipeline Preview */}
        <div className="mt-10 rounded-2xl border border-slate-200/80 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {networkHops.map((hop, i) => (
              <div key={hop} className="flex items-center gap-2">
                <span className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs font-semibold text-slate-800 shadow-2xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
                  {hop}
                </span>
                {i < networkHops.length - 1 && (
                  <ArrowRight className="hidden h-3.5 w-3.5 text-indigo-500 sm:block" />
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Capabilities Grid */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {features.map((f) => {
          const Icon = f.icon;
          return (
            <div
              key={f.title}
              className="rounded-2xl border border-slate-200 bg-white/90 p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-950/85"
            >
              <div
                className={`inline-flex h-10 w-10 items-center justify-center rounded-xl ${f.accent}`}
              >
                <Icon className="h-5 w-5" />
              </div>
              <h2 className="mt-3 text-sm font-bold text-slate-900 dark:text-white">
                {f.title}
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                {f.desc}
              </p>
            </div>
          );
        })}
      </section>

      {/* Demo Credentials Card */}
      <section className="rounded-2xl border border-indigo-200/70 bg-indigo-50/60 p-5 dark:border-indigo-500/25 dark:bg-indigo-950/25">
        <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-800 dark:text-indigo-300">
          {t.hero.demoCredentials}
        </h3>
        <div className="mt-3 grid grid-cols-1 gap-3 font-mono text-xs sm:grid-cols-3">
          <div className="rounded-xl bg-white p-3 dark:bg-slate-950">
            <span className="font-bold text-indigo-600 dark:text-indigo-400">ADMIN</span>
            <p className="mt-1 text-slate-800 dark:text-slate-200">admin@korapay.dev</p>
          </div>
          <div className="rounded-xl bg-white p-3 dark:bg-slate-950">
            <span className="font-bold text-emerald-600 dark:text-emerald-400">MERCHANT</span>
            <p className="mt-1 text-slate-800 dark:text-slate-200">merchant@korapay.dev</p>
          </div>
          <div className="rounded-xl bg-white p-3 dark:bg-slate-950">
            <span className="font-bold text-amber-600 dark:text-amber-400">DEVELOPER</span>
            <p className="mt-1 text-slate-800 dark:text-slate-200">dev@korapay.dev</p>
          </div>
        </div>
      </section>
    </div>
  );
}
