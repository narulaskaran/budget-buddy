// The drawer a bill and the add form open in, over the list so it keeps its
// place. Closing goes back to where it was opened from.
import {
  useCanGoBack,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Drawer } from "@/components/ui/drawer";

export function useClose() {
  const router = useRouter();
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();
  const show = useSearch({ strict: false }).show;
  return () => {
    if (canGoBack) router.history.back();
    else void navigate({ to: "/recurring", search: show ? { show } : {} });
  };
}

export function Sheet({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  const close = useClose();
  return (
    <Drawer
      open
      title={title}
      description={description}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {children}
    </Drawer>
  );
}
