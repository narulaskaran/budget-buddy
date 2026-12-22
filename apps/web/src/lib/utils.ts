import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Without this, tailwind-merge reads `text-hero` as a colour and drops it.
const merge = extendTailwindMerge({
  extend: {
    theme: {
      text: [
        "micro",
        "small",
        "body",
        "aside",
        "heading",
        "figure",
        "title",
        "figure-lg",
        "hero",
      ],
      radius: ["tag", "control", "panel"],
      shadow: ["panel", "raised", "modal"],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return merge(clsx(inputs));
}
