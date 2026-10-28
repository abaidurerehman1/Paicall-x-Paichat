import { useState } from "react";
import { useNavigate } from "@/chat/lib/router";
import { useQuery } from "@tanstack/react-query";
import { Search, Bot, LayoutDashboard, FolderOpen, BarChart3, Users, CreditCard, Settings } from "lucide-react";
import { useAuth } from "@/chat/contexts/AuthContext";
import { api } from "@/chat/lib/api";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/chat/components/ui/command";

const navCommands = [
  { title: "Dashboard", url: "/dashboard", icon: LayoutDashboard },
  { title: "My Chatbots", url: "/dashboard/chatbots", icon: Bot },
  { title: "Knowledge Base", url: "/dashboard/knowledge", icon: FolderOpen },
  { title: "Analytics", url: "/dashboard/analytics", icon: BarChart3 },
  { title: "Leads", url: "/dashboard/leads", icon: Users },
  { title: "Billing", url: "/dashboard/billing", icon: CreditCard },
  { title: "Settings", url: "/dashboard/settings", icon: Settings },
];

export function DashboardSearch() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { user } = useAuth();

  const { data: chatbots } = useQuery({
    queryKey: ["chatbots", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const res = await api<{ data: any[] }>("/api/chatbots");
      return res.data.map((b) => ({ id: b.id, name: b.name }));
    },
    enabled: !!user && open,
  });

  // Ctrl/⌘+K belongs to the platform command menu (it lists the chat pages too);
  // this search is opened from its button.
  const go = (url: string) => {
    setOpen(false);
    navigate(url);
  };

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-2 rounded-lg border border-sidebar-border bg-sidebar-accent/30 px-3 py-2 text-sm text-sidebar-foreground/60 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground transition-colors"
      >
        <Search className="h-4 w-4 shrink-0" />
        <span className="flex-1 text-left truncate">Search chat pages and chatbots...</span>
      </button>

      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandInput placeholder="Jump to a page or chatbot..." />
        <CommandList>
          <CommandEmpty>No results found.</CommandEmpty>
          <CommandGroup heading="Navigation">
            {navCommands.map((item) => (
              <CommandItem key={item.url} onSelect={() => go(item.url)}>
                <item.icon className="h-4 w-4 mr-2" />
                {item.title}
              </CommandItem>
            ))}
          </CommandGroup>
          {chatbots && chatbots.length > 0 && (
            <CommandGroup heading="Your Chatbots">
              {chatbots.map((bot) => (
                <CommandItem key={bot.id} onSelect={() => go(`/dashboard/chatbots/builder/${bot.id}`)}>
                  <Bot className="h-4 w-4 mr-2" />
                  {bot.name}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
      </CommandDialog>
    </>
  );
}
