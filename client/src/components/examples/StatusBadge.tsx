import { StatusBadge } from "../StatusBadge";

export default function StatusBadgeExample() {
  return (
    <div className="p-8 flex flex-wrap gap-4">
      <StatusBadge status="pending" />
      <StatusBadge status="in_progress" />
      <StatusBadge status="calling" />
      <StatusBadge status="completed" />
      <StatusBadge status="failed" />
      <StatusBadge status="scheduled" />
      <StatusBadge status="hot" />
      <StatusBadge status="warm" />
      <StatusBadge status="cold" />
    </div>
  );
}
