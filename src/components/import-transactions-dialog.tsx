

"use client";

import { useState, useMemo, type ReactNode, useEffect, useRef } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogTrigger,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { ArrowRight, FileUp, Loader2 } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "./ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";
import { cn } from "@/lib/utils";
import type { Transaction, Category, SubCategory } from "@/types";
import { Badge } from "./ui/badge";
import { useCategories } from "@/hooks/use-categories";
import { useAccounts } from "@/hooks/use-accounts";
import { useAllTransactions } from "@/hooks/use-transactions";
import {
  prepareTransactionImport,
  TransactionImportPersistenceError,
  type TransactionImportSummary,
} from "@/lib/transaction-import";
import { calendarDateToLedgerDate } from "@/lib/ledger-date";
import { minorToMajor, parseMoneyToMinor } from "@/lib/money";

type ImportStep = "upload" | "mapping" | "review";

const REQUIRED_COLUMNS = ['date', 'description', 'credit', 'debit'] as const;
type RequiredColumn = typeof REQUIRED_COLUMNS[number];
type OptionalColumn = 'category';


interface ImportTransactionsDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onTransactionsImported: (transactions: Omit<Transaction, 'id'>[]) => Promise<TransactionImportSummary>;
  children?: ReactNode;
}

type ProcessedTransaction = {
    transaction: Omit<Transaction, 'id'>
}

function findCategoryByName(
  categories: Category[],
  name: string,
  type: Category['type']
): Category | SubCategory | undefined {
  const target = name.trim().toLocaleLowerCase();
  const walk = (nodes: (Category | SubCategory)[]): Category | SubCategory | undefined => {
    for (const node of nodes) {
      if (node.name.toLocaleLowerCase() === target) return node;
      const nested = node.subCategories ? walk(node.subCategories) : undefined;
      if (nested) return nested;
    }
    return undefined;
  };

  return walk(categories.filter((category) => category.type === type));
}

export function ImportTransactionsDialog({
  isOpen,
  onOpenChange,
  onTransactionsImported,
  children,
}: ImportTransactionsDialogProps) {
  const [step, setStep] = useState<ImportStep>("upload");
  const [file, setFile] = useState<File | null>(null);
  const [parsedData, setParsedData] = useState<Record<string, string>[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<RequiredColumn | OptionalColumn, string>>({
    date: "",
    description: "",
    credit: "",
    debit: "",
    category: "",
  });
  const [isLoading, setIsLoading] = useState(false);
  const [processedTransactions, setProcessedTransactions] = useState<ProcessedTransaction[]>([]);
  const reviewProcessingRef = useRef(false);

  const { toast } = useToast();
  const { categories, addCategory } = useCategories();
  const {
    activeAccounts,
    primaryAccountId,
    selectedAccountIds,
  } = useAccounts();
  const [selectedImportAccountId, setSelectedImportAccountId] =
    useState("");
  const selectedActiveAccountId =
    selectedAccountIds.length === 1 &&
    activeAccounts.some(
      (account) => account.id === selectedAccountIds[0],
    )
      ? selectedAccountIds[0]
      : undefined;
  const { transactions: allTransactions } = useAllTransactions({
    enabled: isOpen,
    respectAccountFilter: false,
  });

  useEffect(() => {
    if (!isOpen || selectedImportAccountId) return;
    setSelectedImportAccountId(
      selectedActiveAccountId ?? primaryAccountId ?? "",
    );
  }, [
    isOpen,
    primaryAccountId,
    selectedActiveAccountId,
    selectedImportAccountId,
  ]);

  const resetState = () => {
    setStep("upload");
    setFile(null);
    setParsedData([]);
    setHeaders([]);
    setMapping({ date: "", description: "", credit: "", debit: "", category: "" });
    setIsLoading(false);
    setProcessedTransactions([]);
    setSelectedImportAccountId(
      selectedActiveAccountId ?? primaryAccountId ?? "",
    );
    reviewProcessingRef.current = false;
  };

  const handleClose = (open: boolean) => {
    if (!open) {
      resetState();
    }
    onOpenChange(open);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.[0]) {
      const selectedFile = e.target.files[0];
      if (selectedFile.size > 5 * 1024 * 1024) {
        toast({
          variant: "destructive",
          title: "File is too large",
          description: "Choose a CSV file smaller than 5 MB.",
        });
        e.target.value = "";
        return;
      }
      setFile(selectedFile);
    }
  };

  const handleUpload = async () => {
    if (!selectedImportAccountId) {
      toast({
        variant: "destructive",
        title: "Select an account",
        description:
          "Choose the account these transactions belong to.",
      });
      return;
    }
    if (!file) {
      toast({ variant: "destructive", title: "No file selected." });
      return;
    }
    setIsLoading(true);
    try {
      const { default: Papa } = await import("papaparse");
      Papa.parse<Record<string, string>>(file, {
        header: true,
        skipEmptyLines: true,
        delimitersToGuess: [',', '\t', ';'],
        complete: (results) => {
          if (results.errors.length) {
            toast({
              variant: "destructive",
              title: "Error parsing CSV",
              description: results.errors[0].message,
            });
            setIsLoading(false);
            return;
          }
          const parsedHeaders = (results.meta.fields || []).filter(Boolean);
          setHeaders(parsedHeaders);
          const findHeader = (...candidates: string[]) =>
            parsedHeaders.find((header) =>
              candidates.some((candidate) => header.trim().toLocaleLowerCase().includes(candidate))
            ) ?? "";
          setMapping({
            date: findHeader('date', 'posted'),
            description: findHeader('description', 'merchant', 'memo', 'details'),
            credit: findHeader('credit', 'deposit', 'income'),
            debit: findHeader('debit', 'withdrawal', 'expense'),
            category: findHeader('category'),
          });
          setParsedData(results.data);
          setStep("mapping");
          setIsLoading(false);
        },
      });
    } catch (error) {
      console.error("CSV parser failed to load:", error);
      setIsLoading(false);
      toast({
        variant: "destructive",
        title: "Unable to read CSV",
        description: "The CSV tools could not be loaded. Check your connection and try again.",
      });
    }
  };
  
  const canProceedToReview = useMemo(() => {
    return REQUIRED_COLUMNS.every(col => mapping[col] && headers.includes(mapping[col]));
  }, [mapping, headers]);

  useEffect(() => {
    if (step !== "review" || reviewProcessingRef.current) return;
    reviewProcessingRef.current = true;

    const processAndSetTransactions = async () => {
        const expenseFallback = findCategoryByName(categories, 'Uncategorized', 'expense')
          ?? await addCategory({
            name: 'Uncategorized',
            type: 'expense',
            icon: 'HelpCircle',
          });
        const incomeFallback = findCategoryByName(categories, 'Other Income', 'income')
          ?? await addCategory({
            name: 'Other Income',
            type: 'income',
            icon: 'Landmark',
          });
    
        const transactions = parsedData
          .map((row) => {
            const dateStr = row[mapping.date];
            const descriptionStr = row[mapping.description];

            if (!dateStr || !descriptionStr || descriptionStr.trim() === "") {
              return null;
            }
            
            let amountVal: number | null = null;
            let type: 'income' | 'expense' | null = null;
            
            // Clean the strings more thoroughly
            const creditStr = (row[mapping.credit] || "").toString().trim();
            const debitStr = (row[mapping.debit] || "").toString().trim();
            
            // Remove currency symbols, commas, and other non-numeric characters except decimal points and minus signs
            const creditCleaned = creditStr.replace(/[$,\s]/g, '').replace(/[^0-9.-]/g, '');
            const debitCleaned = debitStr.replace(/[$,\s]/g, '').replace(/[^0-9.-]/g, '');
            
            const creditMinor = creditCleaned === '' ? 0 : parseMoneyToMinor(creditCleaned);
            const debitMinor = debitCleaned === '' ? 0 : parseMoneyToMinor(debitCleaned);
            const creditAmount = minorToMajor(creditMinor);
            const debitAmount = minorToMajor(debitMinor);
            let amountMinor: number | null = null;
            
            // Handle different scenarios
            if (!isNaN(creditAmount) && creditAmount > 0) {
              type = 'income';
              amountVal = Math.abs(creditAmount); // Ensure positive
              amountMinor = Math.abs(creditMinor);
            } else if (!isNaN(debitAmount) && debitAmount > 0) {
              type = 'expense';
              amountVal = Math.abs(debitAmount); // Ensure positive
              amountMinor = Math.abs(debitMinor);
            } else if (!isNaN(debitAmount) && debitAmount < 0) {
              // Handle negative values in debit column (some CSVs use negative for expenses)
              type = 'expense';
              amountVal = Math.abs(debitAmount);
              amountMinor = Math.abs(debitMinor);
            } else if (!isNaN(creditAmount) && creditAmount < 0) {
              // Handle negative values in credit column
              type = 'expense';
              amountVal = Math.abs(creditAmount);
              amountMinor = Math.abs(creditMinor);
            } else {
              return null;
            }
            
            if (type === null || amountVal === null || amountMinor === null || amountVal === 0) {
              return null;
            }

            const date = new Date(dateStr);
            if (isNaN(date.getTime())) {
              return null;
            }
            
            const importedCategory = row[mapping.category] || "";
            const matchedCategory = findCategoryByName(categories, importedCategory, type);
            const fallbackCategory = type === 'income' ? incomeFallback : expenseFallback;
            const finalCategory = matchedCategory ?? fallbackCategory;

            const transaction = {
              amount: amountVal,
              amountMinor,
              date: calendarDateToLedgerDate(date),
              ledgerDate: calendarDateToLedgerDate(date),
              description: descriptionStr.trim(),
              type: type,
              category: finalCategory.name,
              categoryId: finalCategory.id,
              accountId: selectedImportAccountId,
            };
            
            return {
              transaction,
            };
          })
          .filter(Boolean) as ProcessedTransaction[];

        setProcessedTransactions(transactions);
    }

    void processAndSetTransactions().catch((error) => {
      console.error('Unable to prepare transaction preview:', error);
      reviewProcessingRef.current = false;
      setStep('mapping');
      toast({
        variant: 'destructive',
        title: 'Could not prepare the preview',
        description: 'Please check your category access and try again.',
      });
    });

  }, [
    step,
    parsedData,
    mapping,
    categories,
    addCategory,
    selectedImportAccountId,
    toast,
  ]);

  const importPreview = useMemo(
    () => prepareTransactionImport(
      processedTransactions.map((item) => item.transaction),
      allTransactions
    ),
    [processedTransactions, allTransactions]
  );

  const handleImport = async () => {
    const transactionsWithCategory = processedTransactions.filter(item => item.transaction.category);
    if(transactionsWithCategory.length === 0) {
        toast({ variant: "destructive", title: "No valid transactions to import.", description: "Please ensure at least one transaction has a category selected." });
        return;
    }
    
    setIsLoading(true);
    try {
      const transactionsToImport = transactionsWithCategory.map(item => item.transaction as Omit<Transaction, 'id'>);
      const result = await onTransactionsImported(transactionsToImport);
      toast({
          title: "Import complete",
          description: `${result.imported} added${result.duplicates ? `; ${result.duplicates} probable duplicate${result.duplicates === 1 ? '' : 's'} skipped` : ''}${result.summaryRebuildFailed ? ". Financial summaries are refreshing and will catch up shortly." : "."}`,
      });
      handleClose(false);
    } catch (error) {
      console.error('Transaction import failed:', error);
      if (error instanceof TransactionImportPersistenceError && error.imported > 0) {
        toast({
          variant: 'destructive',
          title: 'Import partially complete',
          description: `${error.imported} transaction${error.imported === 1 ? '' : 's'} saved before the failure. Retry the import to safely continue; probable duplicates will be skipped.`,
        });
        setIsLoading(false);
        return;
      }
      toast({
        variant: 'destructive',
        title: 'Import failed',
        description: error instanceof Error
          ? error.message
          : 'No transactions were saved. Check your connection and try again.',
      });
      setIsLoading(false);
    }
  }

  const handleCategoryChange = (index: number, newCategory: string) => {
    setProcessedTransactions(current => {
      const newTransactions = [...current];
      const transaction = newTransactions[index].transaction;
      if (transaction.type === "transfer") return current;
      transaction.category = newCategory;
      transaction.categoryId = findCategoryByName(
        categories,
        newCategory,
        transaction.type
      )?.id;
      return newTransactions;
    })
  }
  
  const availableCategories = useMemo(() => {
    const incomeCats = new Set<string>();
    const expenseCats = new Set<string>();
    const processCats = (cats: (Category | SubCategory)[], type: 'income' | 'expense') => {
        cats.forEach(c => {
            const targetSet = (c as Category).type === 'income' || type === 'income' ? incomeCats : expenseCats;
            if(c.name) targetSet.add(c.name);
            if (c.subCategories) {
                processCats(c.subCategories, (c as Category).type || type);
            }
        });
    };
    processCats(categories.filter(c => c.type === 'income'), 'income');
    processCats(categories.filter(c => c.type === 'expense'), 'expense');

    return { 
        income: Array.from(incomeCats).filter(Boolean), 
        expense: Array.from(expenseCats).filter(Boolean) 
    };
  }, [categories]);

  const renderContent = () => {
    switch (step) {
      case "upload":
        return (
          <>
            <DialogHeader>
              <DialogTitle>Step 1: Upload CSV</DialogTitle>
              <DialogDescription>
                Select a CSV file with your transactions. Make sure it has columns for date, description, credit (income), and debit (expense).
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label htmlFor="import-account">
                  Destination account
                </Label>
                <Select
                  value={selectedImportAccountId}
                  onValueChange={setSelectedImportAccountId}
                >
                  <SelectTrigger id="import-account">
                    <SelectValue placeholder="Select an account" />
                  </SelectTrigger>
                  <SelectContent>
                    {activeAccounts.map((account) => (
                      <SelectItem
                        key={account.id}
                        value={account.id}
                      >
                        {account.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Every transaction in this file will be assigned to
                  this account.
                </p>
              </div>
              <label className="flex h-40 w-full cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed hover:bg-muted sm:h-48">
                <div className="flex flex-col items-center justify-center pt-5 pb-6">
                  <FileUp className="w-10 h-10 mb-3 text-muted-foreground" />
                  <p className="mb-2 text-sm text-muted-foreground">
                    <span className="font-semibold">Click to upload</span> or drag and drop
                  </p>
                  <p className="text-xs text-muted-foreground">CSV (MAX. 5MB)</p>
                </div>
                <input type="file" className="hidden" accept=".csv" onChange={handleFileChange}/>
              </label>
              {file && <p className="mt-2 text-sm text-center text-muted-foreground">{file.name}</p>}
            </div>
            <DialogFooter>
              <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
              <Button
                onClick={handleUpload}
                disabled={
                  !file || !selectedImportAccountId || isLoading
                }
              >
                {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Upload & Continue
                <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </DialogFooter>
          </>
        );
      case "mapping":
        return (
          <>
            <DialogHeader>
              <DialogTitle>Step 2: Map Columns</DialogTitle>
              <DialogDescription>
                Match the columns from your CSV to the required transaction fields.
              </DialogDescription>
            </DialogHeader>
            <div className="py-4 space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                     {(['date', 'description'] as const).map(col => (
                        <div key={col} className="space-y-2">
                            <Label className="capitalize">{col} <span className="text-destructive">*</span></Label>
                            <Select value={mapping[col]} onValueChange={(value) => setMapping(prev => ({...prev, [col]: value}))}>
                                <SelectTrigger>
                                    <SelectValue placeholder="Select CSV column" />
                                </SelectTrigger>
                                <SelectContent>
                                    {headers.map(header => (
                                        <SelectItem key={header} value={header}>{header}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    ))}
                </div>
                <div className="border p-4 rounded-md space-y-4">
                    <p className="text-sm text-muted-foreground">
                        Provide separate columns for your income (credit) and expenses (debit).
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                         <div className="space-y-2">
                            <Label>Credit (Income) <span className="text-destructive">*</span></Label>
                            <Select value={mapping.credit} onValueChange={(value) => setMapping(prev => ({...prev, credit: value}))}>
                                <SelectTrigger>
                                    <SelectValue placeholder="Select credit column" />
                                </SelectTrigger>
                                <SelectContent>
                                    {headers.map(header => (<SelectItem key={header} value={header}>{header}</SelectItem>))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-2">
                            <Label>Debit (Expense) <span className="text-destructive">*</span></Label>
                            <Select value={mapping.debit} onValueChange={(value) => setMapping(prev => ({...prev, debit: value}))}>
                                <SelectTrigger>
                                    <SelectValue placeholder="Select debit column" />
                                </SelectTrigger>
                                <SelectContent>
                                    {headers.map(header => (<SelectItem key={header} value={header}>{header}</SelectItem>))}
                                </SelectContent>
                            </Select>
                        </div>
                    </div>
                </div>
                <div>
                     <Label>Category (Optional)</Label>
                      <Select value={mapping.category} onValueChange={(value) => setMapping(prev => ({...prev, category: value}))}>
                        <SelectTrigger>
                            <SelectValue placeholder="Select category column" />
                        </SelectTrigger>
                        <SelectContent>
                            {headers.map(header => (
                                <SelectItem key={header} value={header}>{header}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
            </div>
            <DialogFooter>
                <Button variant="outline" onClick={() => setStep('upload')}>Back</Button>
                <Button onClick={() => {
                  reviewProcessingRef.current = false;
                  setStep('review');
                }} disabled={!canProceedToReview}>
                    Review Data
                    <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
            </DialogFooter>
          </>
        );
        case "review":
        return (
          <>
            <DialogHeader>
              <DialogTitle>Step 3: Review & Confirm</DialogTitle>
              <DialogDescription>
                Review the transactions to be imported. Found {processedTransactions.length} valid rows; {importPreview.duplicates} probable duplicate{importPreview.duplicates === 1 ? '' : 's'} will be skipped.
              </DialogDescription>
            </DialogHeader>
            <div className="py-4">
              <div className="h-64 overflow-y-auto border rounded-md">
                <Table>
                  <TableHeader className="sticky top-0 bg-secondary">
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead>Category</TableHead>
                       <TableHead>Type</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {processedTransactions.slice(0, 100).map((item, index) => (
                      <TableRow key={index}>
                        <TableCell>{new Date(item.transaction.date).toLocaleDateString()}</TableCell>
                        <TableCell>{item.transaction.description}</TableCell>
                         <TableCell>
                           <Select 
                              value={item.transaction.category} 
                              onValueChange={(value) => handleCategoryChange(index, value)}
                            >
                                <SelectTrigger className="w-[180px] h-8">
                                    <SelectValue placeholder="Select category" />
                                </SelectTrigger>
                                <SelectContent>
                                    {(item.transaction.type === 'income' ? availableCategories.income : availableCategories.expense).map(cat => (
                                        <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                         </TableCell>
                        <TableCell>
                          <Badge variant={item.transaction.type === 'income' ? 'default' : 'secondary'} className={cn(item.transaction.type === 'income' ? 'bg-emerald-500/10 text-emerald-700' : 'bg-red-500/10 text-red-700', 'border-none')}>
                              {item.transaction.type}
                          </Badge>
                        </TableCell>
                        <TableCell className={cn("text-right font-code", item.transaction.type === 'income' ? 'text-emerald-600' : 'text-foreground')}>
                          {item.transaction.type === 'income' ? '+' : '-'}
                          {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(item.transaction.amount)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {parsedData.length > 100 && <p className="text-xs text-center text-muted-foreground mt-2">Showing a preview of the first 100 of {processedTransactions.length} valid transactions. All will be imported.</p>}
            </div>
            <DialogFooter>
                 <Button variant="outline" onClick={() => setStep('mapping')}>Back</Button>
                 <Button onClick={handleImport} disabled={isLoading || importPreview.transactions.length === 0}>
                    {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Confirm & Import
                 </Button>
            </DialogFooter>
          </>
        );
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
        {children ? <DialogTrigger asChild>{children}</DialogTrigger> : null}
        <DialogContent className="sm:max-w-3xl" onInteractOutside={(e) => e.preventDefault()}>
            {renderContent()}
        </DialogContent>
    </Dialog>
  );
}
