"use client";

import { useCallback, useEffect, useState } from "react";
import { onSnapshot, query, where } from "firebase/firestore";

import { useAuth } from "@/hooks/use-auth";
import { userCollectionRef } from "@/hooks/use-firestore-user-collection";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import type { BankDuplicate } from "@/lib/bank-duplicates";

/** Bank entries held back because they look like entries already in the books. */
export function useBankDuplicates() {
  const { user } = useAuth();
  const [duplicates, setDuplicates] = useState<BankDuplicate[]>([]);
  const [error, setError] = useState(false);

  useEffect(() => {
    setDuplicates([]);
    setError(false);
    if (!user) return;
    return onSnapshot(
      query(userCollectionRef(user.uid, "categorizationAudit"), where("type", "==", "bank-duplicate")),
      (snapshot) => {
        setError(false);
        setDuplicates(
          snapshot.docs
            .map((document) => ({ ...document.data(), id: document.id }) as BankDuplicate)
            .filter((duplicate) => duplicate.status === "waiting")
            .sort((left, right) => right.transaction.date.localeCompare(left.transaction.date)),
        );
      },
      (snapshotError) => {
        console.error("Possible duplicates could not load:", snapshotError);
        setError(true);
      },
    );
  }, [user]);

  const resolve = useCallback(async (transactionIds: string[], answer: "same" | "separate") => {
    if (!user) throw new Error("Sign in first.");
    const response = await authenticatedFetch(user, "/api/plaid/duplicates", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ transactionIds, answer }),
    });
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(payload.error ?? "Your answer was not saved.");
  }, [user]);

  return { duplicates, error, resolve };
}
