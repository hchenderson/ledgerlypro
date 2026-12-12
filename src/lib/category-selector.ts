import type { Category, SubCategory } from "@/types";

export interface CategorySelectorOption {
  id: string;
  name: string;
  type: Category["type"];
  path: string[];
  pathIds: string[];
  depth: number;
  value?: string;
}

export function buildCategorySelectorOptions(
  categories: Category[],
  type?: Category["type"],
): CategorySelectorOption[] {
  const options: CategorySelectorOption[] = [];

  const walk = (
    items: Array<Category | SubCategory>,
    categoryType: Category["type"],
    parents: string[],
    parentIds: string[],
  ) => {
    items.forEach((item) => {
      const path = [...parents, item.name];
      options.push({
        id: item.id,
        name: item.name,
        type: categoryType,
        path,
        pathIds: [...parentIds, item.id],
        depth: path.length - 1,
      });
      if (item.subCategories?.length) {
        walk(item.subCategories, categoryType, path, [...parentIds, item.id]);
      }
    });
  };

  categories
    .filter((category) => !type || category.type === type)
    .forEach((category) => walk([category], category.type, [], []));

  return options;
}

export function categorySelectorSecondaryLabel(
  option: Pick<CategorySelectorOption, "path" | "type">,
): string {
  const ancestors = option.path.slice(0, -1).reverse();
  const typeLabel = option.type === "income" ? "Income" : "Expense";
  return [...ancestors, typeLabel].join(" › ");
}

export function categorySelectorSearchText(
  option: Pick<CategorySelectorOption, "name" | "path" | "type">,
): string {
  return [
    option.name,
    ...option.path,
    option.type,
    option.type === "income" ? "Income" : "Expense",
  ].join(" ");
}

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase();
}

export function filterCategorySelectorOptions(
  options: CategorySelectorOption[],
  query: string,
): CategorySelectorOption[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return options;

  return options
    .map((option, index) => {
      const name = normalize(option.name);
      const searchText = normalize(categorySelectorSearchText(option));
      if (!terms.every((term) => searchText.includes(term))) return null;

      // A complete match in the leaf name is more useful than a match that
      // only appears in an ancestor or transaction type. Keep the original
      // hierarchy order for ties.
      const directMatch = terms.every((term) => name.includes(term));
      const nameMatchCount = terms.filter((term) => name.includes(term)).length;
      return {
        option,
        index,
        score: directMatch ? 0 : nameMatchCount > 0 ? 1 : 2,
      };
    })
    .filter((result): result is { option: CategorySelectorOption; index: number; score: number } => Boolean(result))
    .sort((left, right) => left.score - right.score || left.index - right.index)
    .map((result) => result.option);
}
