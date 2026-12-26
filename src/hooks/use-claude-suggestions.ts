"use client";

import { useEffect, useState } from "react";
import { onSnapshot, query, where } from "firebase/firestore";

import { useAuth } from "@/hooks/use-auth";
import { userCollectionRef } from "@/hooks/use-firestore-user-collection";

export interface ClaudeSuggestion {
  transactionId: string;
  kind: "category" | "transfer" | "refund" | "unsure";
  categoryId?: string;
  categoryName?: string;
  reason: string;
}

/** What Claude thought about entries it left for the owner, by transaction id. */
export function useClaudeSuggestions() {
  const { user } = useAuth();
  const [suggestions, setSuggestions] = useState<ReadonlyMap<string, ClaudeSuggestion>>(new Map());

  useEffect(() => {
    if (!user) {
      setSuggestions(new Map());
      return;
    }
    return onSnapshot(
      query(userCollectionRef(user.uid, "categorizationAudit"), where("type", "==", "claude-suggestion")),
      (snapshot) => setSuggestions(new Map(snapshot.docs.map((document) => {
        const suggestion = document.data() as ClaudeSuggestion;
        return [suggestion.transactionId, suggestion];
      }))),
      // The list works without suggestions, so a failure here only hides them.
      (error) => console.error("Suggestions could not load:", error),
    );
  }, [user]);

  return suggestions;
}
