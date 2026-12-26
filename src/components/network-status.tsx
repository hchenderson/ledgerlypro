"use client";

import { useEffect, useState } from "react";

export function NetworkStatus() {
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    const updateStatus = () => setIsOffline(!navigator.onLine);

    updateStatus();
    window.addEventListener("online", updateStatus);
    window.addEventListener("offline", updateStatus);

    return () => {
      window.removeEventListener("online", updateStatus);
      window.removeEventListener("offline", updateStatus);
    };
  }, []);

  if (!isOffline) return null;

  return (
    <p
      className="fixed inset-x-0 top-0 z-[100] border-b border-warning bg-background px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-center text-sm font-medium"
      role="status"
      aria-live="polite"
    >
      You are offline. Changes may not save until you reconnect.
    </p>
  );
}
