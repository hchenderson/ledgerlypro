"use client";

import { Check, ChevronsUpDown, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  buildCategorySelectorOptions,
  categorySelectorSearchText,
  categorySelectorSecondaryLabel,
  filterCategorySelectorOptions,
  type CategorySelectorOption,
} from "@/lib/category-selector";
import { cn } from "@/lib/utils";
import type { Category } from "@/types";

type CategorySelectorProps = {
  categories: Category[];
  value?: string;
  onValueChange: (value: string) => void;
  type?: Category["type"];
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  "aria-label"?: string;
  includeAll?: boolean;
  allValue?: string;
  allLabel?: string;
  selectableIds?: ReadonlySet<string>;
  valueForCategory?: (option: CategorySelectorOption) => string;
  additionalOptions?: Array<{ value: string; label: string }>;
};

function CategoryOptionContent({ option }: { option: CategorySelectorOption }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate font-medium">{option.name}</span>
      <span className="block truncate text-xs text-muted-foreground">
        {categorySelectorSecondaryLabel(option)}
      </span>
    </span>
  );
}

export function CategorySelector({
  categories,
  value = "",
  onValueChange,
  type,
  placeholder = "Select a category",
  searchPlaceholder = "Search categories…",
  disabled = false,
  className,
  id,
  "aria-label": ariaLabel,
  includeAll = false,
  allValue = "all",
  allLabel = "All Categories",
  selectableIds,
  valueForCategory,
  additionalOptions = [],
}: CategorySelectorProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const options = useMemo(() => {
    const built = buildCategorySelectorOptions(categories, type).filter(
      (option) => !selectableIds || selectableIds.has(option.id),
    );
    return built.map((option) => ({
      ...option,
      value: valueForCategory?.(option) ?? option.id,
    }));
  }, [categories, selectableIds, type, valueForCategory]);
  const filteredOptions = useMemo(
    () => filterCategorySelectorOptions(options, query),
    [options, query],
  );
  const selectedOption = options.find((option) => option.value === value);
  const selectedAdditionalOption = additionalOptions.find((option) => option.value === value);

  useEffect(() => {
    if (open) {
      const timeout = window.setTimeout(() => inputRef.current?.focus(), 0);
      return () => window.clearTimeout(timeout);
    }
    setQuery("");
  }, [open]);

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-controls={searchId}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn("h-auto min-h-10 w-full min-w-0 justify-between gap-2 py-2 text-left", className)}
        >
          {selectedOption ? (
            <CategoryOptionContent option={selectedOption} />
          ) : selectedAdditionalOption ? (
            <span className="truncate font-normal">{selectedAdditionalOption.label}</span>
          ) : value === allValue && includeAll ? (
            <span className="truncate font-normal">{allLabel}</span>
          ) : (
            <span className="truncate font-normal text-muted-foreground">{placeholder}</span>
          )}
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] min-w-[18rem] max-w-[calc(100vw-1rem)] p-0"
        align="start"
      >
        <Command shouldFilter={false} id={searchId}>
          <label htmlFor={`${searchId}-input`} className="sr-only">{searchPlaceholder}</label>
          <CommandInput
            ref={inputRef}
            id={`${searchId}-input`}
            value={query}
            onValueChange={setQuery}
            placeholder={searchPlaceholder}
          />
          <CommandList className="max-h-[min(22rem,calc(100dvh-8rem))]">
            <CommandEmpty>{options.length ? `No categories match “${query.trim()}”.` : "No categories available."}</CommandEmpty>
            {includeAll ? (
              <CommandItem
                value={allValue}
                onSelect={() => {
                  onValueChange(allValue);
                  setOpen(false);
                }}
              >
                <Check className={cn("mr-2 h-4 w-4", value === allValue ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                <span className="font-medium">{allLabel}</span>
              </CommandItem>
            ) : null}
            {additionalOptions.map((option) => (
              <CommandItem
                key={option.value}
                value={option.label}
                onSelect={() => {
                  onValueChange(option.value);
                  setOpen(false);
                }}
              >
                <Check className={cn("mr-2 h-4 w-4", value === option.value ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                <span className="font-medium">{option.label}</span>
              </CommandItem>
            ))}
            {filteredOptions.map((option) => (
              <CommandItem
                key={option.value}
                value={categorySelectorSearchText(option)}
                onSelect={() => {
                  onValueChange(option.value ?? option.id);
                  setOpen(false);
                }}
                className="items-start"
              >
                <Check className={cn("mr-2 mt-0.5 h-4 w-4 shrink-0", value === option.value ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                <CategoryOptionContent option={option} />
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

type CategoryMultiSelectProps = {
  categories?: Category[];
  options?: Array<{ value: string; label: string }>;
  selected: string[];
  onChange: (selected: string[]) => void;
  type?: Category["type"];
  valueForCategory?: (option: CategorySelectorOption) => string;
  includeUncategorized?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  maxDisplayItems?: number;
  className?: string;
};

export function CategoryMultiSelect({
  categories = [],
  options: suppliedOptions,
  selected,
  onChange,
  type,
  valueForCategory,
  includeUncategorized = false,
  placeholder = "Select categories…",
  searchPlaceholder = "Search categories…",
  maxDisplayItems = 3,
  className,
}: CategoryMultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const searchId = useId();
  const options = useMemo(() => {
    if (suppliedOptions) {
      return suppliedOptions.map((supplied) => {
        const withoutType = supplied.label.replace(/^(Income|Expense)\s*[·•]\s*/i, "");
        const path = withoutType.split(/\s*(?:>|›)\s*/).filter(Boolean);
        const optionType = /^income/i.test(supplied.label) ? "income" : "expense";
        return {
          id: supplied.value,
          value: supplied.value,
          name: path.at(-1) ?? withoutType,
          path: path.length ? path : [withoutType],
          pathIds: [supplied.value],
          type: optionType as Category["type"],
          depth: Math.max(0, path.length - 1),
        } satisfies CategorySelectorOption;
      });
    }
    return buildCategorySelectorOptions(categories, type).map((option) => ({
      ...option,
      value: valueForCategory?.(option) ?? option.id,
    }));
  }, [categories, suppliedOptions, type, valueForCategory]);
  const filteredOptions = useMemo(() => filterCategorySelectorOptions(options, query), [options, query]);
  const selectedOptions = options.filter((option) => selected.includes(option.value ?? option.id));

  useEffect(() => {
    if (open) {
      const timeout = window.setTimeout(() => inputRef.current?.focus(), 0);
      return () => window.clearTimeout(timeout);
    }
    setQuery("");
  }, [open]);

  const toggle = (value: string) => {
    onChange(selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value]);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" role="combobox" aria-expanded={open} className={cn("h-auto min-h-10 w-full min-w-0 justify-between gap-2", className)}>
          <span className="flex min-w-0 flex-1 flex-wrap gap-1">
            {selectedOptions.length ? selectedOptions.slice(0, maxDisplayItems).map((option) => (
              <Badge key={option.value} variant="secondary" className="max-w-full gap-1 font-normal">
                <span className="max-w-40 truncate">{option.name}</span>
                <X className="h-3 w-3 shrink-0" aria-hidden="true" />
              </Badge>
            )) : <span className="truncate text-sm font-normal text-muted-foreground">{placeholder}</span>}
            {selectedOptions.length > maxDisplayItems ? <Badge variant="secondary">+{selectedOptions.length - maxDisplayItems}</Badge> : null}
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[18rem] max-w-[calc(100vw-1rem)] p-0" align="start">
        <Command shouldFilter={false}>
          <label htmlFor={`${searchId}-input`} className="sr-only">{searchPlaceholder}</label>
          <CommandInput ref={inputRef} id={`${searchId}-input`} value={query} onValueChange={setQuery} placeholder={searchPlaceholder} />
          <CommandList className="max-h-[min(22rem,calc(100dvh-8rem))]">
            <CommandEmpty>{options.length ? `No categories match “${query.trim()}”.` : "No categories available."}</CommandEmpty>
            {includeUncategorized && (!type || type === "expense" || type === "income") ? (
              <CommandItem value={`${type ?? "expense income"} uncategorized`} onSelect={() => toggle(`${type ?? "expense"}:uncategorized`)}>
                <Check className={cn("mr-2 h-4 w-4", selected.includes(`${type ?? "expense"}:uncategorized`) ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                <span><span className="block font-medium">Uncategorized</span><span className="block text-xs text-muted-foreground">{type ? (type === "income" ? "Income" : "Expense") : "Income › Expense"}</span></span>
              </CommandItem>
            ) : null}
            {filteredOptions.map((option) => {
              const value = option.value ?? option.id;
              return <CommandItem key={value} value={categorySelectorSearchText(option)} onSelect={() => toggle(value)} className="items-start">
                <Check className={cn("mr-2 mt-0.5 h-4 w-4 shrink-0", selected.includes(value) ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                <CategoryOptionContent option={option} />
              </CommandItem>;
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
