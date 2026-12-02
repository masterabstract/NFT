import { Suspense } from "react";
import { Composer } from "@/components/Composer";

export const metadata = { title: "Propose a trade" };

export default function Page() {
  return (
    <Suspense fallback={<p className="text-mist">Loading…</p>}>
      <Composer />
    </Suspense>
  );
}
