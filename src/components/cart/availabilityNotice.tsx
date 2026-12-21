import type { useAvailability } from "@/src/context/useAvailability";

export function AvailabilityNotice({ check, details = false }: {
  check: ReturnType<typeof useAvailability>; details?: boolean;
}) {
  if (check.loading) return <p role="status" className="text-sm text-neon-gray">Checking availability…</p>;
  if (check.valid) return check.priceChanged
    ? <p role="status" className="text-sm text-neon-white">Prices changed. Review the updated total.</p>
    : null;
  return (
    <div role="alert" className="space-y-1 text-sm text-neon-white">
      {check.failed ? "Could not check availability. Please try again." :
        details || !check.checked ? check.issues.map((message, index) => <p key={index}>{message}</p>) :
        "Review the highlighted items before checkout."}
      {" "}<button type="button" className="text-neon-pink underline" onClick={check.retry}>Check again</button>
    </div>
  );
}
