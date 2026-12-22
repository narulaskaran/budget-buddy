import { ApiError } from "../errors.ts";
import { CatalogError } from "@budget-buddy/db/catalog";
import { CursorError } from "@budget-buddy/db/cursor";

export function fromCatalog<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof CatalogError)
      throw new ApiError(
        error.status,
        error.status === 404 ? "not_found" : "validation_error",
        error.message,
        error.fields,
      );
    if (error instanceof CursorError)
      throw new ApiError(
        400,
        "validation_error",
        "Check the highlighted fields.",
        { cursor: "Enter a valid cursor." },
      );
    throw error;
  }
}

export const writeHeaders = {
  origin: "http://localhost",
  "content-type": "application/json",
};
