import type { Metadata } from "next";
import "./globals.css";
import { AppProviders } from "@/components/providers/AppProviders";
import { Navbar } from "@/components/Navbar";

export const metadata: Metadata = {
  title: "KoraPay Sandbox — Fintech Payment Processing Simulator",
  description:
    "Full-stack Fintech payment gateway sandbox simulator with 3D Secure, antifraud engine, double-entry ledger, idempotency, and HMAC-SHA256 webhooks.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" suppressHydrationWarning>
      <body className="fintech-bg min-h-screen text-slate-900 antialiased transition-colors duration-200 dark:text-slate-100">
        <AppProviders>
          <Navbar />
          <main className="mx-auto w-full max-w-7xl px-4 pb-16 pt-6 sm:px-6 lg:px-8">
            {children}
          </main>
        </AppProviders>
      </body>
    </html>
  );
}
