import { useState } from "react";
import { useAuth } from "@/chat/contexts/AuthContext";
import { AnalyticsTabs } from "@/components/AnalyticsTabs";
import { api } from "@/chat/lib/api";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/chat/components/ui/card";
import { Skeleton } from "@/chat/components/ui/skeleton";
import { Button } from "@/chat/components/ui/button";
import { Calendar } from "@/chat/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/chat/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/chat/components/ui/select";
import { MessageSquare, Users, Bot, TrendingUp, CalendarIcon } from "lucide-react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar } from "recharts";
import { format, subDays, subMonths, startOfDay, endOfDay } from "date-fns";
import { cn } from "@/chat/lib/utils";
import { DateRange } from "react-day-picker";

const presets = [
  { label: "Last 7 days", value: "7d", from: () => subDays(new Date(), 7), to: () => new Date() },
  { label: "Last 30 days", value: "30d", from: () => subDays(new Date(), 30), to: () => new Date() },
  { label: "Last 3 months", value: "3m", from: () => subMonths(new Date(), 3), to: () => new Date() },
  { label: "Last 12 months", value: "12m", from: () => subMonths(new Date(), 12), to: () => new Date() },
];

const AnalyticsPage = () => {
  const { user } = useAuth();
  const [preset, setPreset] = useState("30d");
  const [dateRange, setDateRange] = useState<DateRange | undefined>({
    from: subDays(new Date(), 30),
    to: new Date(),
  });

  const fromISO = dateRange?.from ? format(startOfDay(dateRange.from), "yyyy-MM-dd") : undefined;
  const toISO = dateRange?.to ? format(endOfDay(dateRange.to), "yyyy-MM-dd") : undefined;

  const { data, isLoading } = useQuery({
    queryKey: ["analytics", user?.id, fromISO, toISO],
    queryFn: async () => {
      const q = new URLSearchParams();
      if (fromISO) q.set("from", fromISO);
      if (toISO) q.set("to", toISO);
      return api<{
        usage: { date: string; messages_used: number; chatbot_id: string }[];
        chatbots: { id: string; name: string }[];
        messages: { id: string; role: string; chatbot_id: string }[];
        leads: { id: string; chatbot_id: string }[];
        monthly_messages: number;
      }>(`/api/analytics?${q.toString()}`);
    },
    enabled: !!user,
  });

  const usageByDay = (() => {
    const map = new Map<string, number>();
    for (const row of data?.usage || []) {
      const d = String(row.date).slice(0, 10);
      map.set(d, (map.get(d) || 0) + Number(row.messages_used || 0));
    }
    return [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, messages]) => ({ date, messages }));
  })();

  const perBot = (() => {
    const names = Object.fromEntries((data?.chatbots || []).map((c) => [c.id, c.name]));
    const map = new Map<string, number>();
    for (const m of data?.messages || []) {
      if (m.role !== "user") continue;
      map.set(m.chatbot_id, (map.get(m.chatbot_id) || 0) + 1);
    }
    return [...map.entries()].map(([id, count]) => ({ name: names[id] || id.slice(0, 8), count }));
  })();

  const totalMessages = data?.messages?.length || 0;
  const totalLeads = data?.leads?.length || 0;
  const totalBots = data?.chatbots?.length || 0;

  return (
    <div className="space-y-6">
      <AnalyticsTabs active="chats" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold">Analytics</h1>
          <p className="text-muted-foreground mt-1">Usage across your chatbots.</p>
        </div>
        <div className="flex gap-2">
          <Select
            value={preset}
            onValueChange={(v) => {
              setPreset(v);
              const p = presets.find((x) => x.value === v);
              if (p) setDateRange({ from: p.from(), to: p.to() });
            }}
          >
            <SelectTrigger className="w-[160px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {presets.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" className={cn("justify-start text-left font-normal")}>
                <CalendarIcon className="mr-2 h-4 w-4" />
                {dateRange?.from ? format(dateRange.from, "LLL dd") : "From"} –{" "}
                {dateRange?.to ? format(dateRange.to, "LLL dd") : "To"}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="end">
              <Calendar
                mode="range"
                selected={dateRange}
                onSelect={(r) => {
                  setDateRange(r);
                  setPreset("custom");
                }}
                numberOfMonths={2}
              />
            </PopoverContent>
          </Popover>
        </div>
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Messages", value: totalMessages, icon: MessageSquare },
          { label: "Leads", value: totalLeads, icon: Users },
          { label: "Chatbots", value: totalBots, icon: Bot },
          { label: "This month", value: data?.monthly_messages || 0, icon: TrendingUp },
        ].map((s) => (
          <Card key={s.label}>
            <CardHeader className="pb-2 flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-medium text-muted-foreground">{s.label}</CardTitle>
              <s.icon className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {isLoading ? <Skeleton className="h-8 w-16" /> : <p className="text-2xl font-bold">{s.value}</p>}
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Messages over time</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            {isLoading ? (
              <Skeleton className="h-full w-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={usageByDay}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Line type="monotone" dataKey="messages" stroke="hsl(var(--primary))" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Messages by chatbot</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            {isLoading ? (
              <Skeleton className="h-full w-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={perBot}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default AnalyticsPage;
