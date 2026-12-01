import type { Metadata } from "next";
import PageShell from "@/components/pages/PageShell";
import PricingSection from "@/components/landing/pricingSection";
import FAQs from "@/components/landing/faqs";
import CtaSection from "@/components/pages/CtaSection";

export const metadata: Metadata = {
  title: "Pricing – Repair Shop POS & Booking Software",
  description:
    "Clear pricing for iRepairly repair shop software. POS, repair tickets, inventory, bookings and reports in one plan — pay monthly or save with annual billing.",
  keywords: [
    "repair shop software pricing",
    "repair shop POS cost",
    "repair booking software price",
    "iRepairly pricing",
  ],
  alternates: { canonical: "/pricing" },
};

export default function PricingPage() {
  return (
    <PageShell>
      <PricingSection />
      <FAQs />
      <CtaSection />
    </PageShell>
  );
}
