import { useEffect, useState } from "react";

/** `value`, once it has stopped changing for `wait` milliseconds. */
export function useSettled(value: string, wait: number) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), wait);
    return () => clearTimeout(timer);
  }, [value, wait]);
  return wait ? settled : value;
}
