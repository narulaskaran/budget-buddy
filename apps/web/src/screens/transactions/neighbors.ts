// The order of the rows behind the detail, so it can step through them.
import { createContext } from "react";

export const Neighbors = createContext<{ ids: string[]; more: () => void }>({
  ids: [],
  more: () => {},
});
