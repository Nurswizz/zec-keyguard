import type { Metadata } from "next";
import { Suspense } from "react";
import { OrderView } from "@/components/order-view";

export const metadata: Metadata = { title: "Report order", robots: { index: false } };

export default function OrderPage() {
  return (
    <div className="mx-auto w-full max-w-4xl px-5 py-10 sm:px-8 lg:py-14">
      <Suspense fallback={<p>Loading the order.</p>}>
        <OrderView />
      </Suspense>
    </div>
  );
}
