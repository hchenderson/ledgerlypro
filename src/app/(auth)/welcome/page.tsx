"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { updateProfile } from "firebase/auth";
import { collection, doc, setDoc, writeBatch } from "firebase/firestore";

import { LedgerlyBrand } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useAuth } from "@/hooks/use-auth";
import { defaultBudgets, defaultCategories, defaultGoals, defaultRecurringTransactions, defaultTransactions } from "@/lib/data";
import { db } from "@/lib/firebase";
import { moneyInput } from "@/lib/money";
import type { Budget, Category, Goal, RecurringTransaction, Transaction } from "@/types";

type SetupMode = "empty" | "sample" | "import";

const MODES: Array<[SetupMode, string, string]> = [
  ["empty", "With empty books", "Add your own accounts, categories and transactions."],
  ["import", "With a file from my bank", "Choose a CSV file as soon as setup is done."],
  ["sample", "With example data", "Made-up transactions, budgets and goals to look around with. You can delete them in Settings."],
];

export default function WelcomePage() {
  const { user, setOnboardingComplete } = useAuth();
  const router = useRouter();
  const [name, setName] = useState("");
  const [startingBalance, setStartingBalance] = useState("");
  const [setupMode, setSetupMode] = useState<SetupMode>("empty");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user?.displayName) setName(user.displayName);
  }, [user]);

  const seedDefaultData = async () => {
      if (!user) return;
      const batch = writeBatch(db);
      
      const collections: { [key: string]: (Omit<Transaction, 'id'> | Omit<Category, 'id'> | Omit<Budget, 'id'> | Omit<RecurringTransaction, 'id'> | Omit<Goal, 'id'>)[] } = {
          transactions: defaultTransactions,
          categories: defaultCategories,
          budgets: defaultBudgets,
          recurringTransactions: defaultRecurringTransactions,
          goals: defaultGoals,
      };
  
      for (const [collectionName, data] of Object.entries(collections)) {
          const collRef = collection(db, 'users', user.uid, collectionName);
          data.forEach((item, index) => {
              const existingId = 'id' in item && typeof item.id === 'string' ? item.id : undefined;
              const documentId = existingId ?? `sample-${collectionName}-${index + 1}`;
              batch.set(doc(collRef, documentId), { ...item, id: documentId });
          });
      }
  
      await batch.commit();
  };

  const finish = async (event: FormEvent) => {
    event.preventDefault();
    if (!user) return router.push("/signin");
    const balance = moneyInput(startingBalance || 0);
    if (!name.trim()) return setError("Enter your name.");
    if (balance === null) return setError("Enter the balance in dollars and cents, or leave it blank.");

    setSaving(true);
    setError(null);
    try {
      await updateProfile(user, { displayName: name.trim() });
      const settings = doc(db, "users", user.uid, "settings", "main");
      await setDoc(settings, { startingBalance: balance }, { merge: true });
      if (setupMode === "sample") await seedDefaultData();
      await setDoc(settings, { onboardingComplete: true, dataSchemaVersion: 2 }, { merge: true });
      await setOnboardingComplete(true);
      router.push(setupMode === "import" ? "/transactions?import=1" : "/dashboard");
    } catch (setupError) {
      console.error("Onboarding failed:", setupError);
      setError("Setup could not finish. Check your connection and try again.");
      setSaving(false);
    }
  };

  return (
    <main className="min-h-dvh px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2.5rem,env(safe-area-inset-top))] sm:pt-16">
      <div className="mx-auto w-full max-w-md">
        <LedgerlyBrand className="mb-10" />
        <h1 className="border-b border-rule pb-4 text-[1.375rem] font-semibold leading-tight">Set up your books</h1>
        <form onSubmit={finish} noValidate aria-busy={saving} className="mt-6 space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="name">Your name</Label>
            <Input id="name" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="starting-balance">Balance in your main account (optional)</Label>
            <Input id="starting-balance" type="number" inputMode="decimal" step="0.01" placeholder="0.00" className="tabular-nums" value={startingBalance} onChange={(event) => setStartingBalance(event.target.value)} aria-describedby="starting-balance-help" />
            <p id="starting-balance-help" className="text-sm text-muted-foreground">Just before the first transaction you will enter. You can change it later.</p>
          </div>
          <div>
            <p id="setup-mode" className="text-sm font-medium">How do you want to start?</p>
            <RadioGroup aria-labelledby="setup-mode" value={setupMode} onValueChange={(value) => setSetupMode(value as SetupMode)} className="mt-2 gap-0 border-t">
              {MODES.map(([value, title, description]) => (
                <Label key={value} htmlFor={`mode-${value}`} className="flex cursor-pointer items-start gap-3 border-b py-3 font-normal leading-normal">
                  <RadioGroupItem id={`mode-${value}`} value={value} className="mt-0.5" />
                  <span><span className="block font-medium">{title}</span><span className="block text-sm text-muted-foreground">{description}</span></span>
                </Label>
              ))}
            </RadioGroup>
          </div>
          {error ? <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">{error}</p> : null}
          <Button type="submit" className="h-11 w-full" disabled={saving}>{saving ? "Setting up…" : "Finish setup"}</Button>
        </form>
      </div>
    </main>
  );
}
