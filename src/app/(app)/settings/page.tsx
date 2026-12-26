"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { updateProfile } from "firebase/auth";

import { CategoryMultiSelect } from "@/components/category-selector";
import { PageHeader } from "@/components/page-header";
import { PlaidConnections } from "@/components/plaid/plaid-connections";
import { DeleteData } from "@/components/settings/delete-data";
import { SettingsSection } from "@/components/settings/settings-section";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { SearchableMultiSelect } from "@/components/ui/searchable-multi-select";
import { Switch } from "@/components/ui/switch";
import { normalizeMerchant } from "@/forecast/merchant-normalize";
import { useAccounts } from "@/hooks/use-accounts";
import { useAuth } from "@/hooks/use-auth";
import { useCategories } from "@/hooks/use-categories";
import { useToast } from "@/hooks/use-toast";
import { useAllTransactions } from "@/hooks/use-transactions";
import { displayAccountBalance, normalizeOpeningBalance } from "@/lib/accounts";
import { DEFAULT_DASHBOARD_PREFERENCES, HOME_SECTION_OPTIONS, type DashboardCardId } from "@/lib/dashboard-preferences";
import type { BudgetingMode } from "@/types";
import { moneyInput, moneyInputText } from "@/lib/money";

const TIME_ZONES: Array<[string, string]> = [
  ["America/New_York", "Eastern (New York)"],
  ["America/Chicago", "Central (Chicago)"],
  ["America/Denver", "Mountain (Denver)"],
  ["America/Phoenix", "Arizona (Phoenix)"],
  ["America/Los_Angeles", "Pacific (Los Angeles)"],
  ["America/Anchorage", "Alaska (Anchorage)"],
  ["Pacific/Honolulu", "Hawaii (Honolulu)"],
  ["UTC", "UTC"],
];

const METHODS: Array<[BudgetingMode, string, string]> = [
  ["tracking", "Tracking", "Set limits for categories and compare them with what was spent."],
  ["envelope", "Envelopes", "Set aside real cash from your accounts for each purpose."],
  ["hybrid", "Both", "Use envelopes and category limits together."],
];

export default function SettingsPage() {
  const { toast } = useToast();
  const {
    user, showInstructions, setShowInstructions, budgetingMode, setBudgetingMode, envelopeSettings, setEnvelopeSettings,
    forecastSettings, setForecastSettings, dashboardPreferences, setDashboardPreferences, reportingTimeZone, setReportingTimeZone,
  } = useAuth();
  const { categories } = useCategories();
  const { accounts, primaryAccountId, updateAccount } = useAccounts();
  const { transactions } = useAllTransactions({ respectAccountFilter: false });
  const mainAccount = accounts.find((account) => account.id === primaryAccountId);
  const savedOpening = mainAccount ? displayAccountBalance(mainAccount, mainAccount.openingBalance) : 0;

  const [name, setName] = useState("");
  const [timeZone, setTimeZone] = useState(reportingTimeZone);
  const [opening, setOpening] = useState("");
  const [cushion, setCushion] = useState("0");
  const [homeCards, setHomeCards] = useState<DashboardCardId[]>(dashboardPreferences.visibleCards);
  const [homeIncluded, setHomeIncluded] = useState<string[]>(dashboardPreferences.includedCategoryKeys);
  const [homeExcluded, setHomeExcluded] = useState<string[]>(dashboardPreferences.excludedCategoryKeys);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => setName(user?.displayName ?? ""), [user]);
  useEffect(() => setTimeZone(reportingTimeZone), [reportingTimeZone]);
  useEffect(() => setOpening(moneyInputText(savedOpening)), [savedOpening]);
  useEffect(() => setCushion(String(envelopeSettings.minimumOperatingBalance)), [envelopeSettings.minimumOperatingBalance]);
  useEffect(() => {
    setHomeCards(dashboardPreferences.visibleCards);
    setHomeIncluded(dashboardPreferences.includedCategoryKeys);
    setHomeExcluded(dashboardPreferences.excludedCategoryKeys);
  }, [dashboardPreferences]);

  /** Confirms a setting only once it has been stored. */
  const store = async (key: string, title: string, save: () => Promise<unknown>) => {
    setSaving(key);
    try {
      await save();
      toast({ title });
    } catch (error) {
      console.error(error);
      toast({ variant: "destructive", title: "That setting was not saved", description: error instanceof Error ? error.message : "Try again." });
    } finally {
      setSaving(null);
    }
  };
  const submit = (action: () => void) => (event: FormEvent) => { event.preventDefault(); action(); };

  const saveOpening = () => {
    const balance = moneyInput(opening);
    if (!mainAccount || balance === null) {
      toast({ variant: "destructive", title: "Enter the opening balance in dollars and cents" });
      return;
    }
    void store("opening", "Opening balance saved", () => updateAccount(mainAccount.id, { openingBalance: normalizeOpeningBalance(mainAccount.type, balance) }));
  };

  const forecastCategories = useMemo(
    () => categories.filter((category) => category.type === "expense").map((category) => ({ value: category.name, label: category.name })),
    [categories],
  );
  const homeCategories = useMemo(
    () => categories
      .map((category) => ({ value: `${category.type}:${category.id}`, label: `${category.type === "income" ? "Income" : "Expense"} · ${category.name}` }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    [categories],
  );
  const merchants = useMemo(() => {
    const counts = new Map<string, { name: string; count: number }>();
    for (const transaction of transactions) {
      if (transaction.type !== "expense") continue;
      const { merchantKey, merchantName } = normalizeMerchant(transaction.description);
      if (merchantKey === "unknown") continue;
      const merchant = counts.get(merchantKey) ?? { name: merchantName, count: 0 };
      merchant.count += 1;
      counts.set(merchantKey, merchant);
    }
    return [...counts].sort(([, a], [, b]) => b.count - a.count).slice(0, 50).map(([value, merchant]) => ({ value, label: merchant.name }));
  }, [transactions]);

  const zones = TIME_ZONES.some(([value]) => value === timeZone) ? TIME_ZONES : [[timeZone, timeZone] as [string, string], ...TIME_ZONES];

  return (
    <div>
      <PageHeader title="Settings" />

      <SettingsSection id="profile" title="Profile">
        <form className="space-y-1.5" onSubmit={submit(() => { if (user) void store("name", "Name saved", () => updateProfile(user, { displayName: name.trim() })); })}>
          <Label htmlFor="name">Name</Label>
          <div className="flex gap-2">
            <Input id="name" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} />
            <Button type="submit" variant="outline" disabled={saving === "name"}>Save name</Button>
          </div>
        </form>
        <p className="text-sm">Signed in as {user?.email}</p>
      </SettingsSection>

      <SettingsSection id="time-zone" title="Time zone" note="Decides which day a transaction belongs to in reports and forecasts. Quarterly reports you already saved do not change.">
        <div className="flex gap-2">
          <NativeSelect aria-label="Reporting time zone" value={timeZone} onChange={(event) => setTimeZone(event.target.value)}>
            {zones.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </NativeSelect>
          <Button variant="outline" disabled={saving === "zone"} onClick={() => void store("zone", "Reporting time zone saved", () => setReportingTimeZone(timeZone))}>Save time zone</Button>
        </div>
      </SettingsSection>

      <SettingsSection id="main-account" title="Main account" note={<>Other accounts are set up on the <Link href="/accounts" className="text-link">Accounts</Link> page.</>}>
        {mainAccount ? (
          <form className="space-y-1.5" onSubmit={submit(saveOpening)}>
            <Label htmlFor="starting-balance">{mainAccount.classification === "liability" ? "Opening amount owed" : "Opening balance"} for {mainAccount.name}</Label>
            <div className="flex gap-2">
              <Input id="starting-balance" type="number" inputMode="decimal" step="0.01" className="tabular-nums" value={opening} onChange={(event) => setOpening(event.target.value)} aria-describedby="starting-balance-help" />
              <Button type="submit" variant="outline" disabled={saving === "opening"}>Save balance</Button>
            </div>
            <p id="starting-balance-help" className="text-sm text-muted-foreground">The balance just before the first transaction in Ledgerly. Changing it changes every balance after it.</p>
          </form>
        ) : <p className="text-muted-foreground">No main account yet. <Link href="/accounts" className="text-link text-foreground">Set one up</Link></p>}
      </SettingsSection>

      <SettingsSection id="budgeting-method" title="Budgeting method" note="Changes which planning tools you see. Your transactions and reports stay the same.">
        <RadioGroup aria-label="Budgeting method" value={budgetingMode} onValueChange={(value) => void store("method", "Budgeting method saved", () => setBudgetingMode(value as BudgetingMode))} className="gap-0 border-t">
          {METHODS.map(([value, title, description]) => (
            <Label key={value} htmlFor={`method-${value}`} className="flex cursor-pointer items-start gap-3 border-b py-3 font-normal leading-normal">
              <RadioGroupItem id={`method-${value}`} value={value} className="mt-0.5" />
              <span><span className="block font-medium">{title}</span><span className="block text-sm text-muted-foreground">{description}</span></span>
            </Label>
          ))}
        </RadioGroup>
        {budgetingMode !== "tracking" ? (
          <>
            <form className="space-y-1.5" onSubmit={submit(() => void store("cushion", "Minimum balance saved", () => setEnvelopeSettings({ minimumOperatingBalance: Math.max(0, Number(cushion) || 0) })))}>
              <Label htmlFor="minimum-operating-balance">Keep at least this much in the main account</Label>
              <div className="flex gap-2">
                <Input id="minimum-operating-balance" type="number" min="0" step="0.01" inputMode="decimal" className="tabular-nums" value={cushion} onChange={(event) => setCushion(event.target.value)} />
                <Button type="submit" variant="outline" disabled={saving === "cushion"}>Save minimum</Button>
              </div>
              <p className="text-sm text-muted-foreground">Ledgerly stops you from funding an envelope if it would leave less than this.</p>
            </form>
            <div className="flex items-center justify-between gap-4">
              <div><Label htmlFor="funding-suggestions">Suggest envelope funding</Label><p className="text-sm text-muted-foreground">After income arrives. Suggestions never move money.</p></div>
              <Switch id="funding-suggestions" checked={envelopeSettings.fundingSuggestions} onCheckedChange={(fundingSuggestions) => void store("suggestions", fundingSuggestions ? "Suggestions turned on" : "Suggestions turned off", () => setEnvelopeSettings({ fundingSuggestions }))} />
            </div>
          </>
        ) : null}
      </SettingsSection>

      <SettingsSection id="home" title="Home" note="Needs attention and the year budget always show.">
        <fieldset>
          <legend className="mb-1 text-sm font-medium">Show on Home</legend>
          <div className="grid gap-x-8 sm:grid-cols-2">
            {HOME_SECTION_OPTIONS.map((option) => (
              <Label key={option.label} className="flex min-h-11 cursor-pointer items-center gap-3 border-b font-normal md:min-h-9">
                <Checkbox
                  checked={option.cards.some((id) => homeCards.includes(id))}
                  onCheckedChange={(checked) => setHomeCards((current) => checked ? [...new Set([...current, ...option.cards])] : current.filter((id) => !option.cards.includes(id)))}
                />
                {option.label}
              </Label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Count only these categories</Label>
            <CategoryMultiSelect options={homeCategories} selected={homeIncluded} onChange={(selected) => { setHomeIncluded(selected); setHomeExcluded((current) => current.filter((key) => !selected.includes(key))); }} placeholder="All categories" />
          </div>
          <div className="space-y-1.5">
            <Label>Leave out these categories</Label>
            <CategoryMultiSelect options={homeCategories} selected={homeExcluded} onChange={(selected) => { setHomeExcluded(selected); setHomeIncluded((current) => current.filter((key) => !selected.includes(key))); }} placeholder="None" />
          </div>
        </div>
        <p className="text-sm text-muted-foreground">Category choices change the income and expense figures on Home. Balances and budgets always count everything.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={saving === "home"} onClick={() => void store("home", "Home saved", () => setDashboardPreferences({ visibleCards: homeCards, includedCategoryKeys: homeIncluded, excludedCategoryKeys: homeExcluded }))}>Save Home</Button>
          <Button variant="ghost" onClick={() => { setHomeCards([...DEFAULT_DASHBOARD_PREFERENCES.visibleCards]); setHomeIncluded([]); setHomeExcluded([]); }}>Use defaults</Button>
        </div>
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="show-instructions">Show the getting started steps on Home</Label>
          <Switch id="show-instructions" checked={showInstructions} onCheckedChange={setShowInstructions} />
        </div>
      </SettingsSection>

      <SettingsSection id="forecast" title="Forecast" note="Leave out one-time spending so it does not raise the estimates. Changes save as you make them.">
        <div className="space-y-1.5">
          <Label>Categories to leave out</Label>
          <CategoryMultiSelect options={forecastCategories} selected={forecastSettings?.baselineExclusions?.categories ?? []} onChange={(selected) => setForecastSettings({ baselineExclusions: { categories: selected } })} placeholder="None" />
        </div>
        <div className="space-y-1.5">
          <Label>Merchants to leave out</Label>
          <SearchableMultiSelect options={merchants} selected={forecastSettings?.baselineExclusions?.merchants ?? []} onChange={(selected) => setForecastSettings({ baselineExclusions: { merchants: selected } })} placeholder="None" searchPlaceholder="Search merchants…" />
        </div>
      </SettingsSection>

      <div className="border-b py-6"><PlaidConnections showConnect /></div>

      <DeleteData />
    </div>
  );
}
