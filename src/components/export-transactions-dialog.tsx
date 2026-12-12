
"use client";

import { useState, useMemo } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { Calendar as CalendarIcon, Download } from "lucide-react";
import { Label } from "./ui/label";
import type { Transaction, Category, SubCategory } from "@/types";
import { DateRange } from "react-day-picker";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Calendar } from "./ui/calendar";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { RadioGroup, RadioGroupItem } from "./ui/radio-group";
import { useAccounts } from "@/hooks/use-accounts";
import { transactionDateToDate, transactionLedgerDate } from "@/lib/ledger-date";
import {
  expandTransactionsForReporting,
  sourceTransactionId,
} from "@/lib/transaction-allocations";

interface ExportTransactionsDialogProps {
  transactions: Transaction[];
  categories: Category[];
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ExportTransactionsDialog({
  transactions,
  categories,
  isOpen,
  onOpenChange,
}: ExportTransactionsDialogProps) {
  const [exportType, setExportType] = useState<"all" | "filtered">("all");
  
  // Filter states
  const [dateRange, setDateRange] = useState<DateRange | undefined>();
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [minAmount, setMinAmount] = useState("");
  const [maxAmount, setMaxAmount] = useState("");

  const { toast } = useToast();
  const { getAccountName } = useAccounts();

  const resetState = () => {
    setDateRange(undefined);
    setSelectedCategory("all");
    setMinAmount("");
    setMaxAmount("");
    setExportType("all");
  };

  const handleClose = (open: boolean) => {
    if (!open) {
      resetState();
    }
    onOpenChange(open);
  };
  
  const allCategoryOptions = useMemo(() => {
    const options: { value: string; label: string }[] = [];
    const recurse = (cats: (Category | SubCategory)[]) => {
      cats.forEach(c => {
        options.push({ value: c.name, label: c.name });
        if(c.subCategories) recurse(c.subCategories);
      });
    };
    recurse(categories);
    return options.sort((a, b) => a.label.localeCompare(b.label));
  }, [categories]);

  const filteredTransactions = useMemo(() => {
    if (exportType === "all") return transactions;

    let finalCategoryFilter: string[] = [];
    if (selectedCategory && selectedCategory !== 'all') {
      const getSubCategoryNames = (category: Category | SubCategory): string[] => {
          let names = [category.name];
          if (category.subCategories) {
              category.subCategories.forEach(sub => {
                  names = [...names, ...getSubCategoryNames(sub)];
              });
          }
          return names;
      };

      const findCategoryByName = (name: string, cats: (Category|SubCategory)[]): Category | SubCategory | undefined => {
          for (const cat of cats) {
              if (cat.name === name) return cat;
              if (cat.subCategories) {
                  const found = findCategoryByName(name, cat.subCategories);
                  if (found) return found;
              }
          }
          return undefined;
      };
      
      const mainCategory = findCategoryByName(selectedCategory, categories);
      if (mainCategory) {
        finalCategoryFilter = getSubCategoryNames(mainCategory);
      } else {
        finalCategoryFilter = [selectedCategory];
      }
    }


    return transactions.filter(t => {
      const transactionDate = transactionDateToDate(t);
      const inDateRange = dateRange?.from && dateRange?.to ? 
        (transactionDate >= dateRange.from && transactionDate <= dateRange.to) : true;
      
      const inCategory = finalCategoryFilter.length > 0
        ? expandTransactionsForReporting([t]).some((entry) =>
            finalCategoryFilter.includes(entry.category),
          )
        : true;
      
      const min = minAmount ? parseFloat(minAmount) : -Infinity;
      const max = maxAmount ? parseFloat(maxAmount) : Infinity;
      const inAmountRange = t.amount >= min && t.amount <= max;

      return inDateRange && inCategory && inAmountRange;
    });
  }, [transactions, exportType, dateRange, selectedCategory, minAmount, maxAmount, categories]);

  const handleExport = async () => {
    try {
      if (!filteredTransactions || filteredTransactions.length === 0) {
        toast({
          variant: "destructive",
          title: "No Data",
          description: "No transactions available to export with the selected filters.",
        });
        return;
      }

      const exportData = expandTransactionsForReporting(filteredTransactions).map(transaction => ({
        "Source Transaction ID": sourceTransactionId(transaction),
        "Allocation ID": transaction.allocationId ?? "",
        Date: transaction.date ? transactionLedgerDate(transaction) : '',
        Description: transaction.description || '',
        Account: getAccountName(transaction.accountId),
        Category: transaction.category || '',
        Type: transaction.type || '',
        Direction:
          transaction.type === "transfer"
            ? transaction.transferDirection ?? ""
            : "",
        Amount: transaction.amount || 0,
      }));

      const { default: Papa } = await import("papaparse");
      const csv = Papa.unparse(exportData);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      
      link.setAttribute('href', url);
      link.setAttribute('download', `transactions-export-${format(new Date(), "yyyy-MM-dd")}.csv`);
      link.style.visibility = 'hidden';
      
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      
      URL.revokeObjectURL(url);
      
      toast({
        title: "Export Successful",
        description: `${exportData.length} transactions have been exported.`,
      });
      handleClose(false);
    } catch (error) {
      console.error('Export error:', error);
      toast({
        variant: "destructive",
        title: "Export Failed",
        description: "The export tools could not be loaded or the file could not be created.",
      });
    }
  };


  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
        <DialogContent className="sm:max-w-xl" onInteractOutside={(e) => e.preventDefault()}>
            <DialogHeader>
              <DialogTitle>Export Transactions</DialogTitle>
              <DialogDescription>
                Choose to export all transactions or apply filters for a more specific set of data.
              </DialogDescription>
            </DialogHeader>
            <div className="py-4 space-y-4">
                <RadioGroup value={exportType} onValueChange={(val) => setExportType(val as "all" | "filtered")} className="grid gap-3 sm:grid-cols-2">
                    <div className="flex items-center space-x-2">
                        <RadioGroupItem value="all" id="all" />
                        <Label htmlFor="all">Export all transactions</Label>
                    </div>
                    <div className="flex items-center space-x-2">
                        <RadioGroupItem value="filtered" id="filtered" />
                        <Label htmlFor="filtered">Apply filters</Label>
                    </div>
                </RadioGroup>

                {exportType === 'filtered' && (
                    <div className="border p-4 rounded-md space-y-4 animate-in fade-in-0">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                           <div className="flex flex-col gap-2">
                                <Label>Date Range</Label>
                                <Popover>
                                    <PopoverTrigger asChild>
                                    <Button
                                        id="date"
                                        variant={"outline"}
                                        className={cn(
                                        "w-full justify-start text-left font-normal",
                                        !dateRange && "text-muted-foreground"
                                        )}
                                    >
                                        <CalendarIcon className="mr-2 h-4 w-4" />
                                        {dateRange?.from ? (
                                        dateRange.to ? (
                                            <>
                                            {format(dateRange.from, "LLL dd, y")} -{" "}
                                            {format(dateRange.to, "LLL dd, y")}
                                            </>
                                        ) : (
                                            format(dateRange.from, "LLL dd, y")
                                        )
                                        ) : (
                                        <span>Pick a date</span>
                                        )}
                                    </Button>
                                    </PopoverTrigger>
                                    <PopoverContent className="w-auto p-0" align="start">
                                    <Calendar
                                        initialFocus
                                        mode="range"
                                        defaultMonth={dateRange?.from}
                                        selected={dateRange}
                                        onSelect={setDateRange}
                                        numberOfMonths={2}
                                    />
                                    </PopoverContent>
                                </Popover>
                            </div>
                            <div className="flex flex-col gap-2">
                                <Label>Amount Range</Label>
                                <div className="flex items-center gap-2">
                                    <Input 
                                        type="number"
                                        placeholder="Min amount"
                                        value={minAmount}
                                        onChange={(e) => setMinAmount(e.target.value)}
                                        />
                                    <Input 
                                        type="number"
                                        placeholder="Max amount"
                                        value={maxAmount}
                                        onChange={(e) => setMaxAmount(e.target.value)}
                                        />
                                </div>
                            </div>
                        </div>
                        <div className="flex flex-col gap-2">
                            <Label>Category</Label>
                             <Select value={selectedCategory} onValueChange={setSelectedCategory}>
                                <SelectTrigger>
                                    <SelectValue placeholder="All Categories" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">All Categories</SelectItem>
                                    {allCategoryOptions.map(opt => (
                                    <SelectItem key={opt.value} value={opt.value}>
                                        {opt.label}
                                    </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    </div>
                )}
            </div>
            <DialogFooter>
                 <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
                 <Button onClick={handleExport}>
                    <Download className="mr-2 h-4 w-4" />
                    Export {filteredTransactions.length} Transactions
                 </Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>
  );
}
