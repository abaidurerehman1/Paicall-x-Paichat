import { useState } from "react";
import { useAuth } from "@/chat/contexts/AuthContext";
import { api } from "@/chat/lib/api";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/chat/components/ui/card";
import { Input } from "@/chat/components/ui/input";
import { Button } from "@/chat/components/ui/button";
import { Badge } from "@/chat/components/ui/badge";
import { Skeleton } from "@/chat/components/ui/skeleton";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/chat/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/chat/components/ui/select";
import { Download, Search, Users } from "lucide-react";
import { useToast } from "@/chat/hooks/use-toast";

const LeadsPage = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [chatbotFilter, setChatbotFilter] = useState("all");

  const { data: chatbots } = useQuery({
    queryKey: ["chatbots", user?.id],
    queryFn: async () => {
      const r = await api<{ data: { id: string; name: string }[] }>("/api/chatbots");
      return r.data;
    },
    enabled: !!user,
  });

  const { data: leads, isLoading } = useQuery({
    queryKey: ["leads", chatbotFilter],
    queryFn: async () => {
      const q = chatbotFilter !== "all" ? `?chatbot_id=${chatbotFilter}` : "";
      const r = await api<{ data: any[] }>(`/api/leads${q}`);
      return r.data;
    },
    enabled: !!user,
  });

  const filtered = (leads || []).filter((l) => {
    const q = search.toLowerCase();
    return !q || l.email?.toLowerCase().includes(q) || l.name?.toLowerCase().includes(q);
  });

  const exportCsv = () => {
    const rows = [["Name", "Email", "Chatbot", "Date"], ...filtered.map((l) => [
      l.name || "",
      l.email,
      l.chatbot_name || "",
      new Date(l.created_at).toISOString(),
    ])];
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "leads.csv";
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: "Exported", description: `${filtered.length} leads` });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-display font-bold">Leads</h1>
          <p className="text-muted-foreground mt-1">Captured from public chatbots.</p>
        </div>
        <Button variant="outline" onClick={exportCsv} disabled={!filtered.length}>
          <Download className="h-4 w-4 mr-1" /> Export CSV
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Users className="h-4 w-4" /> {filtered.length} leads
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input className="pl-8" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Select value={chatbotFilter} onValueChange={setChatbotFilter}>
              <SelectTrigger className="w-[200px]"><SelectValue placeholder="All chatbots" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All chatbots</SelectItem>
                {(chatbots || []).map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Chatbot</TableHead>
                  <TableHead>Date</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell>{l.name || "—"}</TableCell>
                    <TableCell>{l.email}</TableCell>
                    <TableCell><Badge variant="secondary">{l.chatbot_name}</Badge></TableCell>
                    <TableCell>{new Date(l.created_at).toLocaleString()}</TableCell>
                  </TableRow>
                ))}
                {!filtered.length && (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center text-muted-foreground py-8">
                      No leads yet. Enable lead capture on a chatbot.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default LeadsPage;
