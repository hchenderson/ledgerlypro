"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import {
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
  writeBatch,
} from "firebase/firestore";

import {
  useFirestoreUserCollection,
  userCollectionRef,
} from "@/hooks/use-firestore-user-collection";
import { useAuth } from "@/hooks/use-auth";
import { chunkArray } from "@/lib/batching";
import {
  buildCategoryPathLabel,
  findCategoryByPath,
} from "@/lib/category-tree";
import { planCategoryImport, type CategoryImportPlan, type CategoryImportRow } from "@/lib/category-import";
import { db } from "@/lib/firebase";
import type {
  Category,
  SubCategory,
  Transaction,
} from "@/types";

export interface CategoriesContextType {
  categories: Category[];
  loading: boolean;
  error: Error | null;
  addCategory: (category: Omit<Category, "id">) => Promise<Category>;
  addSubCategory: (
    parentId: string,
    subCategory: Omit<SubCategory, "id">,
    parentPath?: string[],
  ) => Promise<SubCategory>;
  updateCategory: (
    id: string,
    oldName: string,
    newName: string,
  ) => Promise<void>;
  deleteCategory: (id: string) => Promise<void>;
  updateSubCategory: (
    categoryId: string,
    subCategoryId: string,
    oldName: string,
    newName: string,
    parentPath?: string[],
  ) => Promise<void>;
  deleteSubCategory: (
    categoryId: string,
    subCategoryId: string,
    parentPath?: string[],
  ) => Promise<void>;
  /** Says what a file would add and skip, without saving anything. */
  planImport: (rows: CategoryImportRow[]) => CategoryImportPlan;
  importCategories: (plan: CategoryImportPlan) => Promise<void>;
}

function newSubCategoryId() {
  return `sub_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

const CategoriesContext = createContext<CategoriesContextType | null>(null);

async function updateTransactionCategoryLabels(
  documents: Awaited<ReturnType<typeof getDocs>>["docs"],
  label: string,
) {
  for (const documentChunk of chunkArray(documents, 450)) {
    const batch = writeBatch(db);
    documentChunk.forEach((transactionDocument) => {
      batch.update(transactionDocument.ref, { category: label });
    });
    await batch.commit();
  }
}

async function updateAllocationCategoryLabels(
  userId: string,
  categoryId: string,
  label: string,
) {
  const transactionsRef = userCollectionRef(userId, "transactions");
  const snapshot = await getDocs(query(transactionsRef));
  const affected = snapshot.docs.filter((transactionDocument) => {
    const transaction = transactionDocument.data() as Transaction;
    return transaction.allocations?.some(
      (allocation) => allocation.categoryId === categoryId,
    );
  });
  for (const documentChunk of chunkArray(affected, 450)) {
    const batch = writeBatch(db);
    documentChunk.forEach((transactionDocument) => {
      const transaction = transactionDocument.data() as Transaction;
      batch.update(transactionDocument.ref, {
        allocations: (transaction.allocations ?? []).map((allocation) =>
          allocation.categoryId === categoryId
            ? { ...allocation, category: label }
            : allocation,
        ),
      });
    });
    await batch.commit();
  }
}

export function CategoriesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const {
    items: categories,
    loading,
    error,
    collectionRef,
  } = useFirestoreUserCollection<Category>("categories");
  const migrationUserRef = useRef<string | null>(null);

  useEffect(() => {
    if (!user) {
      migrationUserRef.current = null;
      return;
    }
    if (
      loading ||
      categories.length === 0 ||
      migrationUserRef.current === user.uid
    ) {
      return;
    }

    migrationUserRef.current = user.uid;
    const migrateCategoryIds = async () => {
      const settingsRef = doc(
        db,
        "users",
        user.uid,
        "settings",
        "main",
      );
      const settingsSnapshot = await getDoc(settingsRef);
      const settings = settingsSnapshot.data() ?? {};
      if (
        (settings.categorySchemaVersion ?? 0) >= 1 ||
        (settings.dataSchemaVersion ?? 0) >= 2
      ) {
        return;
      }

      const transactionsRef = userCollectionRef(
        user.uid,
        "transactions",
      );
      const transactionSnapshot = await getDocs(query(transactionsRef));
      const transactionsNeedingCategoryId = transactionSnapshot.docs
        .map(
          (snapshot) =>
            ({
              ...snapshot.data(),
              id: snapshot.id,
            }) as Transaction,
        )
        .filter(
          (transaction) =>
            !transaction.categoryId && transaction.category,
        );

      let updatedCount = 0;
      for (const transactionChunk of chunkArray(
        transactionsNeedingCategoryId,
        450,
      )) {
        const batch = writeBatch(db);
        let chunkWrites = 0;
        for (const transaction of transactionChunk) {
          const matched = findCategoryByPath(
            transaction.category,
            categories,
            transaction.type,
          );
          if (!matched) continue;
          batch.update(doc(transactionsRef, transaction.id), {
            categoryId: matched.id,
          });
          updatedCount += 1;
          chunkWrites += 1;
        }
        if (chunkWrites > 0) await batch.commit();
      }

      await setDoc(
        settingsRef,
        { categorySchemaVersion: 1 },
        { merge: true },
      );
      console.info(
        `Category migration complete: ${updatedCount} transactions updated.`,
      );
    };

    void migrateCategoryIds().catch((migrationError) => {
      migrationUserRef.current = null;
      console.error(
        "Error migrating categoryId for transactions:",
        migrationError,
      );
    });
  }, [categories, loading, user]);

  const addCategory = useCallback(
    async (category: Omit<Category, "id">): Promise<Category> => {
      if (!collectionRef) throw new Error("User not authenticated");
      const newDocumentRef = doc(collectionRef);
      const newCategory = { ...category, id: newDocumentRef.id };
      await setDoc(newDocumentRef, newCategory);
      return newCategory;
    },
    [collectionRef],
  );

  const updateCategory = useCallback(
    async (id: string, _oldName: string, newName: string) => {
      if (!collectionRef || !user) return;
      const categoryDocumentRef = doc(collectionRef, id);
      const categorySnapshot = await getDoc(categoryDocumentRef);
      if (!categorySnapshot.exists()) return;

      await setDoc(
        categoryDocumentRef,
        { name: newName },
        { merge: true },
      );

      const transactionsRef = userCollectionRef(
        user.uid,
        "transactions",
      );
      const transactionSnapshot = await getDocs(
        query(transactionsRef, where("categoryId", "==", id)),
      );
      const updatedLabel =
        buildCategoryPathLabel(id, categories, newName) ?? newName;
      await updateTransactionCategoryLabels(
        transactionSnapshot.docs,
        updatedLabel,
      );
      await updateAllocationCategoryLabels(user.uid, id, updatedLabel);
    },
    [categories, collectionRef, user],
  );

  const deleteCategory = useCallback(
    async (id: string) => {
      if (!collectionRef) return;
      await deleteDoc(doc(collectionRef, id));
    },
    [collectionRef],
  );

  const addSubCategory = useCallback(
    async (
      parentId: string,
      subCategory: Omit<SubCategory, "id">,
      parentPath: string[] = [],
    ): Promise<SubCategory> => {
      if (!collectionRef) throw new Error("User not authenticated");
      const categoryDocumentRef = doc(collectionRef, parentId);
      const newId = newSubCategoryId();
      const newSubCategory: SubCategory = {
        ...subCategory,
        id: newId,
        subCategories: [],
      };

      const parentDocument = await getDoc(categoryDocumentRef);
      if (!parentDocument.exists()) return newSubCategory;
      const data = parentDocument.data();

      const addNested = (
        items: SubCategory[],
        path: string[],
      ): SubCategory[] => {
        if (path.length === 0) return [...items, newSubCategory];
        const [currentId, ...remainingPath] = path;
        return items.map((item) =>
          item.id === currentId
            ? {
                ...item,
                subCategories: addNested(
                  item.subCategories ?? [],
                  remainingPath,
                ),
              }
            : item,
        );
      };

      const targetPath =
        parentPath[0] === parentId
          ? parentPath.slice(1)
          : parentPath;
      const subCategories =
        targetPath.length > 0
          ? addNested(data.subCategories ?? [], targetPath)
          : [...(data.subCategories ?? []), newSubCategory];
      await setDoc(
        categoryDocumentRef,
        { subCategories },
        { merge: true },
      );
      return newSubCategory;
    },
    [collectionRef],
  );

  const updateSubCategory = useCallback(
    async (
      categoryId: string,
      subCategoryId: string,
      _oldName: string,
      newName: string,
      parentPath: string[] = [],
    ) => {
      if (!collectionRef || !user) return;
      const categoryDocumentRef = doc(collectionRef, categoryId);
      const parentDocument = await getDoc(categoryDocumentRef);
      if (parentDocument.exists()) {
        const updateNested = (
          items: SubCategory[],
          path: string[],
        ): SubCategory[] => {
          const [currentId, ...remainingPath] = path;
          if (remainingPath.length === 0) {
            return items.map((item) =>
              item.id === currentId
                ? { ...item, name: newName }
                : item,
            );
          }
          return items.map((item) =>
            item.id === currentId
              ? {
                  ...item,
                  subCategories: updateNested(
                    item.subCategories ?? [],
                    remainingPath,
                  ),
                }
              : item,
          );
        };

        const updatedSubCategories = updateNested(
          parentDocument.data().subCategories ?? [],
          [...parentPath, subCategoryId],
        );
        await setDoc(
          categoryDocumentRef,
          { subCategories: updatedSubCategories },
          { merge: true },
        );
      }

      const transactionsRef = userCollectionRef(
        user.uid,
        "transactions",
      );
      const transactionSnapshot = await getDocs(
        query(
          transactionsRef,
          where("categoryId", "==", subCategoryId),
        ),
      );
      const updatedLabel =
        buildCategoryPathLabel(
          subCategoryId,
          categories,
          newName,
        ) ?? newName;
      await updateTransactionCategoryLabels(
        transactionSnapshot.docs,
        updatedLabel,
      );
      await updateAllocationCategoryLabels(
        user.uid,
        subCategoryId,
        updatedLabel,
      );
    },
    [categories, collectionRef, user],
  );

  const deleteSubCategory = useCallback(
    async (
      categoryId: string,
      subCategoryId: string,
      parentPath: string[] = [],
    ) => {
      if (!collectionRef) return;
      const categoryDocumentRef = doc(collectionRef, categoryId);
      const parentDocument = await getDoc(categoryDocumentRef);
      if (!parentDocument.exists()) return;

      const deleteNested = (
        items: SubCategory[],
        path: string[],
      ): SubCategory[] => {
        const [currentId, ...remainingPath] = path;
        if (remainingPath.length === 0) {
          return items.filter((item) => item.id !== currentId);
        }
        return items.map((item) =>
          item.id === currentId
            ? {
                ...item,
                subCategories: deleteNested(
                  item.subCategories ?? [],
                  remainingPath,
                ),
              }
            : item,
        );
      };

      await setDoc(
        categoryDocumentRef,
        {
          subCategories: deleteNested(
            parentDocument.data().subCategories ?? [],
            [...parentPath, subCategoryId],
          ),
        },
        { merge: true },
      );
    },
    [collectionRef],
  );

  const planImport = useCallback(
    (rows: CategoryImportRow[]) => {
      if (!collectionRef) throw new Error("User not authenticated");
      return planCategoryImport(categories, rows, (kind) =>
        kind === "category" ? doc(collectionRef).id : newSubCategoryId(),
      );
    },
    [categories, collectionRef],
  );

  const importCategories = useCallback(
    async (plan: CategoryImportPlan) => {
      if (!collectionRef) throw new Error("User not authenticated");
      const writes = [
        ...plan.newCategories.map((category) => ({ category, isNew: true })),
        ...plan.changedCategories.map((category) => ({ category, isNew: false })),
      ];
      for (const chunk of chunkArray(writes, 450)) {
        const batch = writeBatch(db);
        for (const { category, isNew } of chunk) {
          const reference = doc(collectionRef, category.id);
          if (isNew) batch.set(reference, category);
          else batch.set(reference, { subCategories: category.subCategories ?? [] }, { merge: true });
        }
        await batch.commit();
      }
    },
    [collectionRef],
  );

  const value = useMemo<CategoriesContextType>(
    () => ({
      categories,
      loading,
      error,
      addCategory,
      addSubCategory,
      updateCategory,
      deleteCategory,
      updateSubCategory,
      deleteSubCategory,
      planImport,
      importCategories,
    }),
    [
      addCategory,
      addSubCategory,
      categories,
      deleteCategory,
      deleteSubCategory,
      error,
      importCategories,
      loading,
      planImport,
      updateCategory,
      updateSubCategory,
    ],
  );

  return (
    <CategoriesContext.Provider value={value}>
      {children}
    </CategoriesContext.Provider>
  );
}

export function useCategories(): CategoriesContextType {
  const context = useContext(CategoriesContext);
  if (!context) {
    throw new Error(
      "useCategories must be used within CategoriesProvider",
    );
  }
  return context;
}
