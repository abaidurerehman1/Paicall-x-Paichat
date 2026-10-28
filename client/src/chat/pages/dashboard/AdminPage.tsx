import { useEffect, useState } from "react";
import { api } from "@/chat/lib/api";
import { useRole } from "@/chat/hooks/use-role";
import { Card, CardContent, CardHeader, CardTitle } from "@/chat/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/chat/components/ui/table";
import { Button } from "@/chat/components/ui/button";
import { Badge } from "@/chat/components/ui/badge";
import { Input } from "@/chat/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/chat/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/chat/components/ui/tabs";
import { Shield, Users, Bot, MessageSquare, RefreshCw, Ban, UserCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Navigate } from "@/chat/lib/router";

type AdminUser = {
  id: string;
  email: string;
  full_name: string | null;
  roles: string[];
  plan: string;
  created_at: string;
  chatbot_count: number;
  is_banned: boolean;
};

const AdminPage = () => {
  const { isAdmin, loading: roleLoading } = useRole();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [activity, setActivity] = useState<any[]>([]);
  const [stripe, setStripe] = useState<any>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const [u, s, a, st] = await Promise.all([
        api<{ data: AdminUser[] }>("/api/admin/users"),
        api("/api/admin/stats"),
        api<{ data: any[] }>("/api/admin/activity?days=30"),
        api("/api/admin/analytics-stripe").catch(() => null),
      ]);
      setUsers(u.data);
      setStats(s);
      setActivity(a.data);
      setStripe(st);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin]);

  const manage = async (user_id: string, action: string, role?: string) => {
    try {
      const r = await api<{ message: string }>("/api/admin/manage-user", {
        method: "POST",
        body: JSON.stringify({ user_id, action, role }),
      });
      toast.success(r.message);
      load();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  if (roleLoading) return <p className="text-muted-foreground">Checking access...</p>;
  if (!isAdmin) return <Navigate to="/dashboard" replace />;

  const filtered = users.filter(
    (u) =>
      !search ||
      u.email.toLowerCase().includes(search.toLowerCase()) ||
      u.full_name?.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-display font-bold flex items-center gap-2">
            <Shield className="h-6 w-6" /> Admin
          </h1>
          <p className="text-muted-foreground mt-1">Users, activity, and billing overview.</p>
        </div>
        <Button variant="outline" onClick={load} disabled={loading}>
          <RefreshCw className={`h-4 w-4 mr-1 ${loading ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Users", value: stats?.users, icon: Users },
          { label: "Chatbots", value: stats?.chatbots, icon: Bot },
          { label: "Messages", value: stats?.messages, icon: MessageSquare },
          { label: "Leads", value: stats?.leads, icon: Users },
        ].map((s) => (
          <Card key={s.label}>
            <CardHeader className="pb-2 flex flex-row items-center justify-between">
              <CardTitle className="text-sm text-muted-foreground">{s.label}</CardTitle>
              <s.icon className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold">{s.value ?? "—"}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs defaultValue="users">
        <TabsList>
          <TabsTrigger value="users">Users</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
          <TabsTrigger value="payments">Payments</TabsTrigger>
        </TabsList>

        <TabsContent value="users" className="space-y-3">
          <Input
            placeholder="Search users"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-sm"
          />
          <Card>
            <CardContent className="pt-6 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Email</TableHead>
                    <TableHead>Plan</TableHead>
                    <TableHead>Bots</TableHead>
                    <TableHead>Roles</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell>
                        <div>
                          <p className="font-medium">{u.email}</p>
                          <p className="text-xs text-muted-foreground">{u.full_name}</p>
                        </div>
                      </TableCell>
                      <TableCell>{u.plan}</TableCell>
                      <TableCell>{u.chatbot_count}</TableCell>
                      <TableCell className="space-x-1">
                        {(u.roles || []).map((r) => (
                          <Badge key={r} variant="secondary">
                            {r}
                          </Badge>
                        ))}
                      </TableCell>
                      <TableCell>
                        <Badge variant={u.is_banned ? "destructive" : "outline"}>
                          {u.is_banned ? "Banned" : "Active"}
                        </Badge>
                      </TableCell>
                      <TableCell className="space-x-1 whitespace-nowrap">
                        {u.is_banned ? (
                          <Button size="sm" variant="outline" onClick={() => manage(u.id, "enable")}>
                            <UserCheck className="h-3 w-3 mr-1" /> Enable
                          </Button>
                        ) : (
                          <Button size="sm" variant="outline" onClick={() => manage(u.id, "disable")}>
                            <Ban className="h-3 w-3 mr-1" /> Disable
                          </Button>
                        )}
                        <Select onValueChange={(role) => manage(u.id, "assign_role", role)}>
                          <SelectTrigger className="w-[120px] h-8 inline-flex">
                            <SelectValue placeholder="Role" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="admin">admin</SelectItem>
                            <SelectItem value="super_admin">super_admin</SelectItem>
                            <SelectItem value="moderator">moderator</SelectItem>
                          </SelectContent>
                        </Select>
                        <Button size="sm" variant="destructive" onClick={() => manage(u.id, "delete")}>
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="activity">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Daily messages (30d)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {activity.map((d) => (
                <div key={String(d.day)} className="flex justify-between text-sm border-b py-2">
                  <span>{String(d.day).slice(0, 10)}</span>
                  <span className="font-medium">{d.messages}</span>
                </div>
              ))}
              {!activity.length && <p className="text-muted-foreground text-sm">No activity yet.</p>}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="payments">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Stripe overview</CardTitle>
            </CardHeader>
            <CardContent className="grid sm:grid-cols-2 gap-4 text-sm">
              {!stripe?.stripe_configured && (
                <p className="text-muted-foreground col-span-2">Stripe not configured on the API.</p>
              )}
              <div>
                Active subscriptions: <strong>{stripe?.activeSubscriptions ?? 0}</strong>
              </div>
              <div>
                MRR: <strong>{stripe?.mrr ?? 0}</strong>
              </div>
              <div>
                Total revenue (sample): <strong>{stripe?.totalRevenue ?? 0}</strong>
              </div>
              <div>
                Customers (sample): <strong>{stripe?.totalCustomers ?? 0}</strong>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default AdminPage;
