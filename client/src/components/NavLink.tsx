import { forwardRef } from "react";
import { Link, useRoute } from "wouter";
import { cn } from "@/lib/utils";

interface NavLinkCompatProps extends Omit<React.ComponentProps<typeof Link>, "className"> {
  className?: string;
  activeClassName?: string;
  /** Not used by wouter; reserved for React Router–style APIs */
  pendingClassName?: string;
}

const NavLink = forwardRef<HTMLAnchorElement, NavLinkCompatProps>(
  ({ className, activeClassName, pendingClassName: _pending, to, href, asChild: _asChild, ...props }, ref) => {
    const target = to ?? href ?? "";
    const [isActive] = useRoute(target);
    return (
      <Link
        ref={ref}
        to={target}
        className={cn(className, isActive && activeClassName)}
        asChild={false}
        {...props}
      />
    );
  },
);

NavLink.displayName = "NavLink";

export { NavLink };
