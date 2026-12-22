// Moving between the demo household and a person's own data. Everything on the
// page belongs to one or the other, so the page starts again after a switch.
import { ApiError } from "@budget-buddy/api-client";
import { useMutation } from "@tanstack/react-query";
import { notify } from "@/components/ui/toast";
import { api, unwrap } from "./api.ts";

export function useDemoSwitch() {
  const { mutate, isPending, isSuccess } = useMutation({
    mutationFn: (demo: boolean) =>
      unwrap(demo ? api.POST("/api/v1/demo") : api.DELETE("/api/v1/demo")),
    onSuccess: () => location.assign("/"),
    onError: (error, demo) =>
      notify(
        demo ? "Couldn’t open the demo" : "Couldn’t leave the demo",
        undefined,
        error instanceof ApiError
          ? error.message
          : "Check your connection and try again.",
      ),
  });
  return { go: mutate, busy: isPending || isSuccess };
}
