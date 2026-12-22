import type { Example } from "@/gallery/screens";
export type Demo = { example: Example; retry: () => void };
export function state({ example, retry }: Demo) {
  return {
    status:
      example === "normal" || example === "awkward"
        ? ("ready" as const)
        : example,
    retry,
  };
}
