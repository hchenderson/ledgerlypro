
"use client";

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import type { BudgetingMode, EnvelopeSettings, ForecastSettings } from '@/types';
import {
  DEFAULT_DASHBOARD_PREFERENCES,
  normalizeDashboardPreferences,
  type DashboardPreferences,
} from '@/lib/dashboard-preferences';
import { DEFAULT_REPORTING_TIME_ZONE, isValidReportingTimeZone } from '@/lib/ledger-date';
import {
  DEFAULT_LEDGERLY_LAYOUT,
  normalizeLedgerlyLayout,
  type LedgerlyLayout,
} from '@/lib/ui-layout';
import type { BudgetViewBasis } from '@/lib/budget-calculations';
import {
  DEFAULT_BUDGET_TABLE_PREFERENCES,
  normalizeBudgetTablePreferences,
  type BudgetTablePreferences,
} from '@/lib/budget-table-preferences';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  onboardingComplete: boolean;
  setOnboardingComplete: (complete: boolean) => Promise<void>;
  showInstructions: boolean;
  setShowInstructions: (show: boolean) => void;
  activeYear: number;
  setActiveYear: (year: number) => void;
  firstYear: number;
  budgetingMode: BudgetingMode;
  setBudgetingMode: (mode: BudgetingMode) => Promise<void>;
  envelopeSettings: EnvelopeSettings;
  setEnvelopeSettings: (settings: Partial<EnvelopeSettings>) => Promise<void>;
  forecastSettings: ForecastSettings;
  setForecastSettings: (settings: Partial<ForecastSettings>) => void;
  dashboardPreferences: DashboardPreferences;
  setDashboardPreferences: (settings: Partial<DashboardPreferences>) => Promise<void>;
  reportingTimeZone: string;
  setReportingTimeZone: (timeZone: string) => Promise<void>;
  uiLayout: LedgerlyLayout;
  setUiLayout: (layout: LedgerlyLayout) => Promise<void>;
  budgetViewBasis: BudgetViewBasis;
  setBudgetViewBasis: (basis: BudgetViewBasis) => Promise<void>;
  budgetTablePreferences: BudgetTablePreferences;
  setBudgetTablePreferences: (settings: Partial<BudgetTablePreferences>) => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({ 
  user: null, 
  loading: true,
  onboardingComplete: false,
  setOnboardingComplete: async () => {},
  showInstructions: false,
  setShowInstructions: () => {},
  activeYear: new Date().getFullYear(),
  setActiveYear: () => {},
  firstYear: new Date().getFullYear(),
  budgetingMode: "tracking",
  setBudgetingMode: async () => {},
  envelopeSettings: { minimumOperatingBalance: 0, fundingSuggestions: true },
  setEnvelopeSettings: async () => {},
  forecastSettings: {},
  setForecastSettings: () => {},
  dashboardPreferences: DEFAULT_DASHBOARD_PREFERENCES,
  setDashboardPreferences: async () => {},
  reportingTimeZone: DEFAULT_REPORTING_TIME_ZONE,
  setReportingTimeZone: async () => {},
  uiLayout: DEFAULT_LEDGERLY_LAYOUT,
  setUiLayout: async () => {},
  budgetViewBasis: "monthly",
  setBudgetViewBasis: async () => {},
  budgetTablePreferences: DEFAULT_BUDGET_TABLE_PREFERENCES,
  setBudgetTablePreferences: async () => {},
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [onboardingComplete, setOnboardingCompleteState] = useState(false);
  const [showInstructions, setShowInstructionsState] = useState(false);
  const [activeYear, setActiveYearState] = useState(new Date().getFullYear());
  const [firstYear, setFirstYearState] = useState(new Date().getFullYear());
  const [budgetingMode, setBudgetingModeState] =
    useState<BudgetingMode>("tracking");
  const [envelopeSettings, setEnvelopeSettingsState] =
    useState<EnvelopeSettings>({
      minimumOperatingBalance: 0,
      fundingSuggestions: true,
    });
  const [forecastSettings, setForecastSettingsState] = useState<ForecastSettings>({});
  const [dashboardPreferences, setDashboardPreferencesState] =
    useState<DashboardPreferences>(DEFAULT_DASHBOARD_PREFERENCES);
  const [reportingTimeZone, setReportingTimeZoneState] = useState(DEFAULT_REPORTING_TIME_ZONE);
  const [uiLayout, setUiLayoutState] = useState<LedgerlyLayout>(
    DEFAULT_LEDGERLY_LAYOUT,
  );
  const [budgetViewBasis, setBudgetViewBasisState] = useState<BudgetViewBasis>("monthly");
  const [budgetTablePreferences, setBudgetTablePreferencesState] = useState<BudgetTablePreferences>(DEFAULT_BUDGET_TABLE_PREFERENCES);
  const uiLayoutRef = useRef<LedgerlyLayout>(DEFAULT_LEDGERLY_LAYOUT);
  const uiLayoutSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const budgetViewSaveQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setUser(user);
      if (user) {
        const userDocRef = doc(db, 'users', user.uid, 'settings', 'main');
        const userDoc = await getDoc(userDocRef);
        
        let settingsData = {
          onboardingComplete: false,
          showInstructions: false,
          activeYear: new Date().getFullYear(),
          firstYear: new Date().getFullYear(),
          budgetingMode: "tracking" as BudgetingMode,
          envelopeSettings: {
            minimumOperatingBalance: 0,
            fundingSuggestions: true,
          } as EnvelopeSettings,
          forecastSettings: {},
          dashboardPreferences: DEFAULT_DASHBOARD_PREFERENCES,
          reportingTimeZone: DEFAULT_REPORTING_TIME_ZONE,
          uiLayout: DEFAULT_LEDGERLY_LAYOUT,
          budgetViewBasis: "monthly" as BudgetViewBasis,
          budgetTablePreferences: DEFAULT_BUDGET_TABLE_PREFERENCES,
        };

        if (userDoc.exists()) {
          const existingData = userDoc.data();
          settingsData = { ...settingsData, ...existingData };
        } else {
          // If the doc doesn't exist, we will create it with defaults.
          await setDoc(userDocRef, settingsData, { merge: true });
        }
        
        setOnboardingCompleteState(prev => prev !== settingsData.onboardingComplete ? settingsData.onboardingComplete : prev);
        setShowInstructionsState(prev => prev !== settingsData.showInstructions ? settingsData.showInstructions : prev);
        setActiveYearState(prev => prev !== settingsData.activeYear ? settingsData.activeYear : prev);
        setFirstYearState(prev => prev !== settingsData.firstYear ? settingsData.firstYear : prev);
        setBudgetingModeState(settingsData.budgetingMode || "tracking");
        setEnvelopeSettingsState({
          minimumOperatingBalance:
            settingsData.envelopeSettings?.minimumOperatingBalance ?? 0,
          fundingSuggestions:
            settingsData.envelopeSettings?.fundingSuggestions ?? true,
        });
        setForecastSettingsState(settingsData.forecastSettings || {});
        setDashboardPreferencesState(
          normalizeDashboardPreferences(settingsData.dashboardPreferences),
        );
        setReportingTimeZoneState(
          isValidReportingTimeZone(settingsData.reportingTimeZone)
            ? settingsData.reportingTimeZone
            : DEFAULT_REPORTING_TIME_ZONE,
        );
        const normalizedLayout = normalizeLedgerlyLayout(settingsData.uiLayout);
        uiLayoutRef.current = normalizedLayout;
        setUiLayoutState(normalizedLayout);
        setBudgetViewBasisState(settingsData.budgetViewBasis === "yearly" ? "yearly" : "monthly");
        setBudgetTablePreferencesState(normalizeBudgetTablePreferences(settingsData.budgetTablePreferences));

      } else {
        // No user, reset to defaults
        setOnboardingCompleteState(false);
        setShowInstructionsState(false);
        setActiveYearState(new Date().getFullYear());
        setFirstYearState(new Date().getFullYear());
        setBudgetingModeState("tracking");
        setEnvelopeSettingsState({
          minimumOperatingBalance: 0,
          fundingSuggestions: true,
        });
        setForecastSettingsState({});
        setDashboardPreferencesState(DEFAULT_DASHBOARD_PREFERENCES);
        setReportingTimeZoneState(DEFAULT_REPORTING_TIME_ZONE);
        uiLayoutRef.current = DEFAULT_LEDGERLY_LAYOUT;
        setUiLayoutState(DEFAULT_LEDGERLY_LAYOUT);
        setBudgetViewBasisState("monthly");
        setBudgetTablePreferencesState(DEFAULT_BUDGET_TABLE_PREFERENCES);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const setOnboardingComplete = useCallback(async (complete: boolean) => {
      setOnboardingCompleteState(complete);
      if (user) {
          const userDocRef = doc(db, 'users', user.uid, 'settings', 'main');
          await setDoc(userDocRef, { onboardingComplete: complete }, { merge: true });
      }
  }, [user]);

  const setShowInstructions = useCallback(async (show: boolean) => {
    setShowInstructionsState(show);
    if (user) {
        const userDocRef = doc(db, 'users', user.uid, 'settings', 'main');
        await setDoc(userDocRef, { showInstructions: show }, { merge: true });
    }
  }, [user]);
  
  const setActiveYear = useCallback(async (year: number) => {
    setActiveYearState(year);
    if (user) {
      const userDocRef = doc(db, 'users', user.uid, 'settings', 'main');
      await setDoc(userDocRef, { activeYear: year }, { merge: true });
    }
  }, [user]);

  const setBudgetingMode = useCallback(async (mode: BudgetingMode) => {
    setBudgetingModeState(mode);
    if (user) {
      const userDocRef = doc(db, 'users', user.uid, 'settings', 'main');
      await setDoc(userDocRef, { budgetingMode: mode }, { merge: true });
    }
  }, [user]);

  const setEnvelopeSettings = useCallback(async (settings: Partial<EnvelopeSettings>) => {
    const nextSettings = { ...envelopeSettings, ...settings };
    setEnvelopeSettingsState(nextSettings);
    if (user) {
      const userDocRef = doc(db, 'users', user.uid, 'settings', 'main');
      await setDoc(userDocRef, { envelopeSettings: nextSettings }, { merge: true });
    }
  }, [envelopeSettings, user]);

  const setDashboardPreferences = useCallback(async (
    settings: Partial<DashboardPreferences>,
  ) => {
    const nextPreferences = normalizeDashboardPreferences({
      ...dashboardPreferences,
      ...settings,
    });
    setDashboardPreferencesState(nextPreferences);
    if (user) {
      const userDocRef = doc(db, 'users', user.uid, 'settings', 'main');
      await setDoc(
        userDocRef,
        { dashboardPreferences: nextPreferences },
        { merge: true },
      );
    }
  }, [dashboardPreferences, user]);

  const setReportingTimeZone = useCallback(async (timeZone: string) => {
    if (!isValidReportingTimeZone(timeZone)) throw new Error("Choose a valid IANA reporting time zone.");
    setReportingTimeZoneState(timeZone);
    if (user) {
      await setDoc(doc(db, 'users', user.uid, 'settings', 'main'), { reportingTimeZone: timeZone }, { merge: true });
    }
  }, [user]);

  const setUiLayout = useCallback(async (layout: LedgerlyLayout) => {
    const normalizedLayout = normalizeLedgerlyLayout(layout);
    const previousLayout = uiLayoutRef.current;
    uiLayoutRef.current = normalizedLayout;
    setUiLayoutState(normalizedLayout);
    const save = async () => {
      if (!user) return;
      await setDoc(
        doc(db, 'users', user.uid, 'settings', 'main'),
        { uiLayout: normalizedLayout },
        { merge: true },
      );
    };
    const queuedSave = uiLayoutSaveQueueRef.current.then(save, save);
    uiLayoutSaveQueueRef.current = queuedSave.catch(() => undefined);
    try {
      await queuedSave;
    } catch (error) {
      if (uiLayoutRef.current === normalizedLayout) {
        uiLayoutRef.current = previousLayout;
        setUiLayoutState(previousLayout);
      }
      throw error;
    }
  }, [user]);

  const setBudgetViewBasis = useCallback(async (basis: BudgetViewBasis) => {
    setBudgetViewBasisState(basis);
    const save = async () => {
      if (!user) return;
      await setDoc(
        doc(db, 'users', user.uid, 'settings', 'main'),
        { budgetViewBasis: basis },
        { merge: true },
      );
    };
    const queuedSave = budgetViewSaveQueueRef.current.then(save, save);
    budgetViewSaveQueueRef.current = queuedSave.catch(() => undefined);
    await queuedSave;
  }, [user]);

  const setBudgetTablePreferences = useCallback(async (settings: Partial<BudgetTablePreferences>) => {
    const next = normalizeBudgetTablePreferences({ ...budgetTablePreferences, ...settings });
    setBudgetTablePreferencesState(next);
    if (user) {
      await setDoc(doc(db, 'users', user.uid, 'settings', 'main'), { budgetTablePreferences: next }, { merge: true });
    }
  }, [budgetTablePreferences, user]);
  
   const setForecastSettings = useCallback(async (settings: Partial<ForecastSettings>) => {
    if (user) {
        const userDocRef = doc(db, 'users', user.uid, 'settings', 'main');
        
        const newSettings: ForecastSettings = {
            ...forecastSettings,
            ...settings,
            baselineExclusions: {
                ...(forecastSettings.baselineExclusions || {}),
                ...(settings.baselineExclusions || {}),
            }
        };

        if (!newSettings.baselineExclusions?.categories?.length && !newSettings.baselineExclusions?.merchants?.length) {
            delete newSettings.baselineExclusions;
        }

        setForecastSettingsState(newSettings);
        await setDoc(userDocRef, { forecastSettings: newSettings }, { merge: true });
    }
  }, [user, forecastSettings]);

  return (
    <AuthContext.Provider value={{ user, loading, onboardingComplete, setOnboardingComplete, showInstructions, setShowInstructions, activeYear, setActiveYear, firstYear, budgetingMode, setBudgetingMode, envelopeSettings, setEnvelopeSettings, forecastSettings, setForecastSettings, dashboardPreferences, setDashboardPreferences, reportingTimeZone, setReportingTimeZone, uiLayout, setUiLayout, budgetViewBasis, setBudgetViewBasis, budgetTablePreferences, setBudgetTablePreferences }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
