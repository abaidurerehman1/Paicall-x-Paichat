import { MetricCard } from "../MetricCard";
import { Phone, Users, Clock, TrendingUp } from "lucide-react";

export default function MetricCardExample() {
  return (
    <div className="p-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
      <MetricCard
        title="Total Calls"
        value="12,543"
        icon={Phone}
        trend={{ value: 12.5, direction: "up" }}
      />
      <MetricCard
        title="Success Rate"
        value="87.3%"
        icon={TrendingUp}
        trend={{ value: 5.2, direction: "up" }}
      />
      <MetricCard
        title="Warm Leads"
        value="1,842"
        icon={Users}
        trend={{ value: 8.1, direction: "up" }}
      />
      <MetricCard
        title="Avg Duration"
        value="2:34"
        icon={Clock}
        subtitle="minutes per call"
      />
    </div>
  );
}
