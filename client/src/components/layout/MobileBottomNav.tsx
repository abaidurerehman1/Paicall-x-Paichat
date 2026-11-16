import * as React from "react";
import { Link, useLocation } from "wouter";
import { cn } from "@/lib/utils";
import { isTabOf, type NavItem } from "@/config/navigation";

interface MobileBottomNavProps {
  items: NavItem[];
  labelFor: (item: NavItem) => string;
}

/**
 * Small fixed bottom nav for phones — the 4-5 most-used sections only.
 * Everything else stays reachable via the hamburger → sidebar drawer.
 */
export function MobileBottomNav({ items, labelFor }: MobileBottomNavProps) {
  const [location] = useLocation();

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-30 flex h-14 items-stretch border-t border-border bg-background/95 backdrop-blur-xl supports-[backdrop-filter]:bg-background/80 md:hidden"
      data-testid="nav-mobile-bottom"
    >
      {items.map((item) => {
        const isActive = location === item.url || location.startsWith(`${item.url}/`) || isTabOf(item, location);
        return (
          <Link
            key={item.key}
            href={item.url}
            className={cn(
              "flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px]",
              isActive ? "text-primary" : "text-muted-foreground"
            )}
            data-testid={`link-mobile-nav-${item.key}`}
          >
            <item.icon className="h-5 w-5" weight={isActive ? "fill" : "regular"} />
            <span className="truncate">{labelFor(item)}</span>
          </Link>
        );
      })}
    </nav>
  );
}
