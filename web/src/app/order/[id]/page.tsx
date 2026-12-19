import type { Metadata } from "next";
import { Suspense } from "react";
import { OrderView } from "@/components/order-view";

export const metadata: Metadata = { title: "Report order", robots: { index: false } };

export default function OrderPage() {
  return (
    <div className="container-page pt-4 lg:pt-6">
      <Suspense fallback={<p>Loading the order.</p>}>
        <OrderView />
      </Suspense>
    </div>
  );
}
