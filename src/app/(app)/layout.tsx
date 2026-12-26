

"use client"

import {
  SidebarProvider,
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarTrigger,
  SidebarInset,
} from "@/components/ui/sidebar"
import { MainNav } from "@/components/main-nav";
import { UserNav } from "@/components/user-nav";
import { useAuth } from "@/hooks/use-auth";
import { useEffect, useMemo, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { MoreHorizontal } from "lucide-react";
import { UserDataProvider } from "@/hooks/use-user-data";
import { useCategories } from "@/hooks/use-categories";
import { AccountsProvider, useAccounts } from "@/hooks/use-accounts";
import { TransactionDataProvider, useAllTransactions, useTransactionData } from "@/hooks/use-transactions";
import { AdSenseScript } from "@/components/adsense-script";
import { useRouter } from 'next/navigation';
import { Button } from "@/components/ui/button";
import { AdBanner } from "@/components/ad-banner";
import { cn } from "@/lib/utils";
import { YearSwitcher } from "@/components/year-switcher";
import { ComparisonProvider } from "@/hooks/use-comparison";
import { LedgerlyBrand } from "@/components/icons";
import { MobileBottomNav } from "@/components/mobile-bottom-nav";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import dynamic from "next/dynamic";
import { AppProviders } from "@/app/providers";
import { AccountSwitcher } from "@/components/account-switcher";
import { useToast } from "@/hooks/use-toast";
import { EnvelopesProvider } from "@/hooks/use-envelopes";
import { calendarDateToLedgerDate } from "@/lib/ledger-date";
import { ComparisonStatus } from "@/components/comparison-status";
import { DisplayMenu } from "@/components/display-menu";
import { useBankDuplicates } from "@/hooks/use-bank-duplicates";
import { isTransactionReviewable } from "@/lib/categorization";
import { LEDGERLY_LAYOUT_DENSITY } from "@/lib/ui-layout";

const NewTransactionSheet = dynamic(
    () =>
        import("@/components/new-transaction-sheet").then(
            (module) => module.NewTransactionSheet,
        ),
    { ssr: false },
);

const ImportTransactionsDialog = dynamic(
    () =>
        import("@/components/import-transactions-dialog").then(
            (module) => module.ImportTransactionsDialog,
        ),
    { ssr: false },
);

const AskLedgerly = dynamic(
    () => import("@/components/chat/ask-ledgerly").then((module) => module.AskLedgerly),
    { ssr: false },
);

const NewTransferSheet = dynamic(
    () =>
        import("@/components/new-transfer-sheet").then(
            (module) => module.NewTransferSheet,
        ),
    { ssr: false },
);


function AppLayoutSkeleton() {
    return (
        <div className="flex min-h-screen">
            <div className="hidden md:flex flex-col w-[13.25rem] border-r">
                <div className="p-4">
                    <Skeleton className="h-8 w-32" />
                </div>
                <div className="p-4 space-y-2">
                    <Skeleton className="h-8 w-full" />
                    <Skeleton className="h-8 w-full" />
                    <Skeleton className="h-8 w-full" />
                </div>
            </div>
            <div className="flex-1">
                <header className="flex h-16 items-center border-b px-6">
                    <Skeleton className="h-8 w-32" />
                    <div className="ml-auto flex items-center gap-4">
                        <Skeleton className="h-8 w-24" />
                        
                    </div>
                </header>
                <main className="p-6">
                    <Skeleton className="h-64 w-full" />
                </main>
            </div>
        </div>
    )
}

function MainAppShell({ children }: { children: React.ReactNode }) {
    const { categories } = useCategories();
    const { addTransaction, addTransfer, importTransactions } = useTransactionData();
    const { activeAccounts } = useAccounts();
    const { user, activeYear, uiLayout } = useAuth();
    // Everything waiting on the review page: entries without a category, and possible duplicates.
    const { transactions: allTransactions } = useAllTransactions({ respectAccountFilter: false });
    const { duplicates } = useBankDuplicates();
    const needsCategory = useMemo(
        () => allTransactions.filter(isTransactionReviewable).length + duplicates.length,
        [allTransactions, duplicates],
    );
    const { toast } = useToast();
    const [isImportSheetOpen, setIsImportSheetOpen] = useState(false);
    const [isNewTxSheetOpen, setIsNewTxSheetOpen] = useState(false);
    const [isTransferSheetOpen, setIsTransferSheetOpen] = useState(false);
    const [isAskOpen, setIsAskOpen] = useState(false);
    
    const systemYear = new Date().getFullYear();
    const isReadOnly = activeYear < systemYear;

    useEffect(() => {
        const url = new URL(window.location.href);
        if (url.searchParams.get('import') !== '1') return;
        setIsImportSheetOpen(true);
        url.searchParams.delete('import');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }, []);

    useEffect(() => {
        document.documentElement.dataset.density = LEDGERLY_LAYOUT_DENSITY[uiLayout];
        return () => {
            delete document.documentElement.dataset.density;
        };
    }, [uiLayout]);

    const showAds =
        process.env.NEXT_PUBLIC_ADSENSE_ENABLED === 'true' &&
        Boolean(process.env.NEXT_PUBLIC_ADSENSE_PUBLISHER_ID) &&
        user?.uid !== process.env.NEXT_PUBLIC_ADSENSE_EXCLUDE_UID;

    useEffect(() => {
        document.body.classList.add("ledgerly-app-shell");
        document.body.classList.toggle("ledgerly-app-shell--with-ads", showAds);

        return () => {
            document.body.classList.remove(
                "ledgerly-app-shell",
                "ledgerly-app-shell--with-ads",
            );
        };
    }, [showAds]);
    
    return (
        <SidebarProvider>
            <a
                href="#main-content"
                className="print:hidden fixed left-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-[100] -translate-y-24 rounded-md bg-primary px-4 py-2 font-semibold text-primary-foreground transition-transform focus:translate-y-0"
            >
                Skip to main content
            </a>
            <Sidebar>
                <SidebarHeader>
                    <LedgerlyBrand className="gap-2.5 px-2 pb-1 pt-3" markClassName="h-7 w-7" />
                </SidebarHeader>
                <SidebarContent>
                    <MainNav needsCategory={needsCategory} />
                </SidebarContent>
                <SidebarFooter>
                    <DisplayMenu />
                    <div className="px-2 pb-2 md:hidden">
                        <UserNav />
                    </div>
                </SidebarFooter>
            </Sidebar>

            <SidebarInset className="flex min-w-0 flex-col">
                 <header className="sticky top-0 z-20 flex h-[calc(3.75rem+env(safe-area-inset-top))] shrink-0 items-center gap-1.5 border-b bg-background px-4 pt-[env(safe-area-inset-top)] print:hidden md:h-14 md:gap-2 md:px-8 md:pt-0 xl:px-12">
                    <SidebarTrigger aria-label="Open navigation menu" className="hidden md:flex" />
                    <YearSwitcher />
                    <AccountSwitcher />
                    <div className="ml-auto flex min-w-0 items-center gap-1.5 md:gap-2">
                        <Button
                            variant="ghost"
                            size="sm"
                            className="hidden md:flex"
                            onClick={() => setIsAskOpen(true)}
                        >
                            Ask Ledgerly
                        </Button>
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={isReadOnly}
                            title={isReadOnly ? "You cannot import transactions into a past year." : "Import transactions"}
                            className="hidden items-center lg:flex"
                            onClick={() => setIsImportSheetOpen(true)}
                        >
                            Import
                        </Button>

                        <Button
                            variant="outline"
                            size="sm"
                            disabled={isReadOnly || activeAccounts.length < 2}
                            title={
                                activeAccounts.length < 2
                                    ? "Add a second account to create a transfer."
                                    : "Transfer money between accounts"
                            }
                            className="hidden items-center lg:flex"
                            onClick={() => setIsTransferSheetOpen(true)}
                        >
                            Transfer
                        </Button>

                        <Button
                            size="sm"
                            disabled={isReadOnly}
                            title={isReadOnly ? "You cannot add transactions to a past year." : "Add new transaction"}
                            aria-label={isReadOnly ? "Adding transactions is unavailable for past years" : "Add transaction"}
                            className="hidden md:flex"
                            onClick={() => setIsNewTxSheetOpen(true)}
                        >
                            Add transaction
                        </Button>

                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-11 w-11 lg:hidden"
                                    aria-label="Open quick actions"
                                >
                                    <MoreHorizontal className="h-5 w-5" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-56">
                                <DropdownMenuItem onSelect={() => setIsAskOpen(true)} className="min-h-11 md:hidden">
                                    Ask Ledgerly
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    disabled={isReadOnly || activeAccounts.length < 2}
                                    onSelect={() => setIsTransferSheetOpen(true)}
                                    className="min-h-11"
                                >
                                    <span>Transfer between accounts</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    disabled={isReadOnly}
                                    onSelect={() => setIsImportSheetOpen(true)}
                                    className="min-h-11"
                                >
                                    <span>Import transactions</span>
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>

                        <div className="hidden md:block">
                            <UserNav />
                        </div>
                    </div>
                    {isImportSheetOpen ? (
                        <ImportTransactionsDialog
                            isOpen={isImportSheetOpen}
                            onOpenChange={setIsImportSheetOpen}
                            onTransactionsImported={importTransactions}
                        />
                    ) : null}
                    {isNewTxSheetOpen ? (
                        <NewTransactionSheet
                            isOpen={isNewTxSheetOpen}
                            onOpenChange={setIsNewTxSheetOpen}
                            onTransactionCreated={async (values) => {
                                const ledgerDate = calendarDateToLedgerDate(values.date);
                                await addTransaction({...values, date: ledgerDate, ledgerDate});
                            }}
                            categories={categories}
                        />
                    ) : null}
                    {isAskOpen ? <AskLedgerly open={isAskOpen} onOpenChange={setIsAskOpen} /> : null}
                    {isTransferSheetOpen ? (
                        <NewTransferSheet
                            isOpen={isTransferSheetOpen}
                            onOpenChange={setIsTransferSheetOpen}
                            onTransferCreated={async (transfer) => {
                                await addTransfer(transfer);
                                toast({
                                    title: "Transfer created",
                                    description:
                                        "Both account entries were created without changing income or expenses.",
                                });
                            }}
                        />
                    ) : null}
                </header>
                <div className="print:hidden"><ComparisonStatus /></div>
                <div className={cn("ledgerly-app-content min-w-0 flex-1 print:pb-0", showAds && "ledgerly-app-content--with-ads")}>
                    <main
                        id="main-content"
                        tabIndex={-1}
                        className="min-w-0 max-w-full flex-1 overflow-y-auto p-4 outline-none md:px-8 md:py-6 xl:px-12 print:overflow-visible print:p-0"
                    >
                        {children}
                    </main>
                </div>
                 {showAds && (
                    <footer className="ledgerly-ad-footer fixed right-0 print:hidden z-30 w-full transition-[width] md:w-[calc(100%-13.25rem)] peer-data-[collapsible=icon]:w-[calc(100%-3rem)]">
                        <AdBanner showAds={showAds} slot="9876543210" className="mx-auto" />
                    </footer>
                )}
                <MobileBottomNav
                    needsCategory={needsCategory}
                    canAdd={!isReadOnly}
                    onAdd={() => setIsNewTxSheetOpen(true)}
                />
            </SidebarInset>
        </SidebarProvider>
    )
}

function AccountDataBoundary({
  children,
  showAds,
}: {
  children: React.ReactNode;
  showAds: boolean;
}) {
  const { loading, error, primaryAccountId } = useAccounts();

  if (loading) return <AppLayoutSkeleton />;
  if (error && !primaryAccountId) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <div role="alert" className="max-w-md border-l-2 border-destructive pl-4">
          <h1 className="text-[1.375rem] font-semibold leading-tight">Your accounts could not load</h1>
          <p className="mt-2">Your records have not changed. Refresh the page to try again.</p>
        </div>
      </div>
    );
  }

  return (
    <TransactionDataProvider>
      <EnvelopesProvider>
        <UserDataProvider>
          <ComparisonProvider>
            <AdSenseScript showAds={showAds} />
            <MainAppShell>{children}</MainAppShell>
          </ComparisonProvider>
        </UserDataProvider>
      </EnvelopesProvider>
    </TransactionDataProvider>
  );
}


function AuthenticatedAppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { user, loading, onboardingComplete } = useAuth();
  
  useEffect(() => {
    if (!loading && !user) {
      router.push('/signin');
    }
     if (!loading && user && !onboardingComplete) {
       router.push('/welcome');
    }
  }, [user, loading, router, onboardingComplete]);
  
  if (loading || !user || !onboardingComplete) {
    return <AppLayoutSkeleton />;
  }
  
  const showAds =
    process.env.NEXT_PUBLIC_ADSENSE_ENABLED === 'true' &&
    Boolean(process.env.NEXT_PUBLIC_ADSENSE_PUBLISHER_ID) &&
    user?.uid !== process.env.NEXT_PUBLIC_ADSENSE_EXCLUDE_UID;

  return (
      <AccountsProvider>
        <AccountDataBoundary showAds={showAds}>
          {children}
        </AccountDataBoundary>
      </AccountsProvider>
  )
}

export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <AppProviders>
      <AuthenticatedAppLayout>{children}</AuthenticatedAppLayout>
    </AppProviders>
  );
}
