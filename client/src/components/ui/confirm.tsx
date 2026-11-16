/**
 * One "are you sure?" for the whole app, in the app's own dialog (the browser's confirm() can't be styled and shows
 * "localhost says"). Any component asks and waits for the answer:
 *
 *   const confirm = useConfirm();
 *   if (await confirm({ title: `Delete "${name}"?`, description: "Contacts in it stop.", confirmLabel: "Delete", destructive: true })) …
 *
 * ConfirmProvider is mounted once at the root (App.tsx). One question at a time; a new one replaces an open one,
 * which then counts as cancelled.
 */
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";

export interface ConfirmOptions {
  title: ReactNode;
  description?: ReactNode;
  /** The confirm button's words; say what happens ("Delete", "End call"), not "OK". */
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button, for what can't be undone (delete, remove, end). */
  destructive?: boolean;
}
type Ask = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<Ask | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const answer = useRef<((ok: boolean) => void) | null>(null);

  const settle = useCallback((ok: boolean) => {
    answer.current?.(ok);
    answer.current = null;
    setOptions(null);
  }, []);

  const ask = useCallback<Ask>((next) => new Promise<boolean>((resolve) => {
    answer.current?.(false); // a question still open counts as cancelled
    answer.current = resolve;
    setOptions(next);
  }), []);

  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      <ConfirmationDialog
        open={options !== null}
        onOpenChange={(open) => { if (!open) settle(false); }}
        title={options?.title ?? ""}
        description={options?.description}
        confirmLabel={options?.confirmLabel ?? "Confirm"}
        cancelLabel={options?.cancelLabel ?? "Cancel"}
        destructive={options?.destructive}
        onConfirm={() => settle(true)}
      />
    </ConfirmContext.Provider>
  );
}

/** Ask the person to confirm; resolves true only when they press the confirm button. */
export function useConfirm(): Ask {
  const ask = useContext(ConfirmContext);
  if (!ask) throw new Error("useConfirm needs <ConfirmProvider> (App.tsx)");
  return ask;
}
