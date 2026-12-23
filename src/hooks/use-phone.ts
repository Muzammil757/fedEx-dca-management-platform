"use client";

import { useEffect, useState } from "react";

// True below 640px (Tailwind's sm breakpoint). False on the server and on
// the first render, so desktop markup never changes.
export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia("(max-width: 639.98px)");
    const update = () => setPhone(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, []);
  return phone;
}
