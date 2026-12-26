import type { Category, SubCategory } from "@/types";

export interface CategoryImportRow {
  name: string;
  type: string;
  parent_name: string;
}

export interface CategoryImportPlan {
  /** New main categories, with everything the file puts inside them. */
  newCategories: Category[];
  /** Existing main categories whose contents change. */
  changedCategories: Category[];
  /** Full paths, in file order, for review before anything is saved. */
  added: string[];
  skipped: Array<{ row: number; name: string; reason: string }>;
}

type Placed = { node: Category | SubCategory; root: Category; path: string[] };

const key = (value: string) => value.trim().toLowerCase();
const MAX_LEVELS = 3;

function copySubcategories(items: SubCategory[] = []): SubCategory[] {
  return items.map((item) => ({ ...item, subCategories: copySubcategories(item.subCategories) }));
}

/**
 * Works out what a category file would do. Rows may list a parent after its
 * children, and every row that cannot be added is returned with the reason.
 */
export function planCategoryImport(
  categories: Category[],
  rows: CategoryImportRow[],
  createId: (kind: "category" | "subcategory") => string,
): CategoryImportPlan {
  const roots: Category[] = categories.map((category) => ({ ...category, subCategories: copySubcategories(category.subCategories) }));
  const placed: Placed[] = [];
  const walk = (node: Category | SubCategory, root: Category, path: string[]) => {
    placed.push({ node, root, path });
    for (const child of node.subCategories ?? []) walk(child, root, [...path, child.name]);
  };
  for (const root of roots) walk(root, root, [root.name]);

  const newRootIds = new Set<string>();
  const changedRootIds = new Set<string>();
  const added: Array<{ row: number; path: string }> = [];
  const skipped: CategoryImportPlan["skipped"] = [];
  let waiting: Array<{ row: number; name: string; type: string; parent: string }> = [];

  rows.forEach((source, index) => {
    const row = index + 2; // The header is line 1.
    const name = source.name.trim();
    const parent = source.parent_name.trim();
    const type = key(source.type);
    if (!name) return void skipped.push({ row, name: "(blank)", reason: "It has no name." });
    if (type !== "income" && type !== "expense") return void skipped.push({ row, name, reason: "Its type must be income or expense." });
    if (parent) return void waiting.push({ row, name, type, parent });
    if (roots.some((root) => key(root.name) === key(name) && root.type === type)) {
      return void skipped.push({ row, name, reason: "It already exists." });
    }
    const category: Category = { id: createId("category"), name, type, icon: "Sparkles", subCategories: [] };
    roots.push(category);
    newRootIds.add(category.id);
    placed.push({ node: category, root: category, path: [name] });
    added.push({ row, path: name });
  });

  // Each pass places the rows whose parent is known, until nothing more fits.
  for (let progress = true; progress && waiting.length > 0;) {
    progress = false;
    const later: typeof waiting = [];
    for (const item of waiting) {
      const parents = placed.filter(({ node, root }) => key(node.name) === key(item.parent) && root.type === item.type);
      if (parents.length === 0) { later.push(item); continue; }
      progress = true;
      if (parents.length > 1) {
        skipped.push({ row: item.row, name: item.name, reason: `More than one category is named “${item.parent}”.` });
        continue;
      }
      const [parent] = parents;
      if (parent.path.length >= MAX_LEVELS) {
        skipped.push({ row: item.row, name: item.name, reason: "Categories can only go three levels deep." });
        continue;
      }
      const siblings = parent.node.subCategories ?? (parent.node.subCategories = []);
      if (siblings.some((sibling) => key(sibling.name) === key(item.name))) {
        skipped.push({ row: item.row, name: item.name, reason: `It already exists in “${parent.node.name}”.` });
        continue;
      }
      const child: SubCategory = { id: createId("subcategory"), name: item.name, icon: "Sparkles", subCategories: [] };
      siblings.push(child);
      if (!newRootIds.has(parent.root.id)) changedRootIds.add(parent.root.id);
      const path = [...parent.path, item.name];
      placed.push({ node: child, root: parent.root, path });
      added.push({ row: item.row, path: path.join(" > ") });
    }
    waiting = later;
  }
  for (const item of waiting) {
    skipped.push({ row: item.row, name: item.name, reason: `Its parent “${item.parent}” was not found.` });
  }

  return {
    newCategories: roots.filter((root) => newRootIds.has(root.id)),
    changedCategories: roots.filter((root) => changedRootIds.has(root.id)),
    added: added.sort((a, b) => a.row - b.row).map((item) => item.path),
    skipped: skipped.sort((a, b) => a.row - b.row),
  };
}
