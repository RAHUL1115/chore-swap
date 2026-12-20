import type { Metadata } from "next";
import { SpendingReportScreen } from "@/components/money/spending-report";

export const metadata: Metadata = { title: "Spending reports · Chore Swap" };

export default function SpendingReportsPage() {
  return <SpendingReportScreen />;
}
