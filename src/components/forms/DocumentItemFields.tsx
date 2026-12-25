"use client";

import { ChevronDown, X } from "lucide-react";
import { GLASS_INPUT_CLASS } from "@/components/ui";
import { MAX_CATEGORY_LENGTH, type DocumentCategory } from "@/types/vault";

const MONO_FIELD_CLASS = `${GLASS_INPUT_CLASS} font-mono text-left`;
export const CUSTOM_CATEGORY_SENTINEL = "__custom__";

export interface DocumentItemFieldsProps {
  documentCategory: DocumentCategory;
  categoryOptions: string[];
  isCustomCategoryMode: boolean;
  customCategoryInput: string;
  expiresAt: string;
  ownerName: string;
  referenceNumber: string;
  onMarkDirty: (field: string) => void;
  onClearError: () => void;
  onDocumentCategoryChange: (value: DocumentCategory) => void;
  onCustomCategoryModeChange: (active: boolean) => void;
  onCustomCategoryInputChange: (value: string) => void;
  onExpiresAtChange: (value: string) => void;
  onOwnerNameChange: (value: string) => void;
  onReferenceNumberChange: (value: string) => void;
}

export function DocumentItemFields({
  documentCategory,
  categoryOptions,
  isCustomCategoryMode,
  customCategoryInput,
  expiresAt,
  ownerName,
  referenceNumber,
  onMarkDirty,
  onClearError,
  onDocumentCategoryChange,
  onCustomCategoryModeChange,
  onCustomCategoryInputChange,
  onExpiresAtChange,
  onOwnerNameChange,
  onReferenceNumberChange,
}: DocumentItemFieldsProps) {
  return (
    <>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:items-end">
        <div className="min-w-0">
          <label
            htmlFor={
              isCustomCategoryMode
                ? "input-custom-doc-category"
                : "input-doc-category"
            }
            className="mb-1.5 block text-xs font-semibold text-ink-secondary"
          >
            קטגוריה
          </label>
          {isCustomCategoryMode ? (
            <div className="flex items-center gap-1.5">
              <input
                id="input-custom-doc-category"
                type="text"
                maxLength={MAX_CATEGORY_LENGTH}
                value={customCategoryInput}
                onChange={(e) => {
                  onMarkDirty("documentCategory");
                  onCustomCategoryInputChange(e.target.value);
                  onClearError();
                }}
                placeholder="למשל: חינוך, מיסים..."
                className={`${GLASS_INPUT_CLASS} flex-1`}
              />
              <button
                id="cancel-custom-category-button"
                type="button"
                aria-label="חזרה לרשימת הקטגוריות"
                onClick={() => {
                  onCustomCategoryModeChange(false);
                  onCustomCategoryInputChange("");
                  onClearError();
                }}
                className="flex h-11 w-10 shrink-0 items-center justify-center rounded-control border border-hairline bg-subtle text-ink-secondary hover:bg-hairline hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="relative">
              <select
                id="input-doc-category"
                value={documentCategory}
                onChange={(e) => {
                  onMarkDirty("documentCategory");
                  if (e.target.value === CUSTOM_CATEGORY_SENTINEL) {
                    onCustomCategoryModeChange(true);
                    onCustomCategoryInputChange("");
                    return;
                  }
                  onDocumentCategoryChange(e.target.value);
                }}
                className={`${GLASS_INPUT_CLASS} pl-9`}
              >
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
                <option value={CUSTOM_CATEGORY_SENTINEL}>
                  + קטגוריה חדשה...
                </option>
              </select>
              <ChevronDown className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            </div>
          )}
        </div>
        <div className="min-w-0">
          <label
            htmlFor="input-doc-expiry"
            className="mb-1.5 block text-xs font-semibold text-ink-secondary"
          >
            תוקף / חידוש
          </label>
          <input
            id="input-doc-expiry"
            type="date"
            value={expiresAt}
            onChange={(e) => {
              onMarkDirty("expiresAt");
              onExpiresAtChange(e.target.value);
            }}
            className={GLASS_INPUT_CLASS}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:items-end">
        <div className="min-w-0">
          <label
            htmlFor="input-doc-owner"
            className="mb-1.5 block text-xs font-semibold text-ink-secondary"
          >
            משויך ל-
          </label>
          <input
            id="input-doc-owner"
            type="text"
            value={ownerName}
            onChange={(e) => {
              onMarkDirty("ownerName");
              onOwnerNameChange(e.target.value);
            }}
            placeholder="משפחתי / שם"
            className={GLASS_INPUT_CLASS}
          />
        </div>
        <div className="min-w-0">
          <label
            htmlFor="input-doc-ref"
            className="mb-1.5 block text-xs font-semibold text-ink-secondary"
          >
            מספר פוליסה / אסמכתא
          </label>
          <input
            id="input-doc-ref"
            type="text"
            dir="ltr"
            value={referenceNumber}
            onChange={(e) => {
              onMarkDirty("referenceNumber");
              onReferenceNumberChange(e.target.value);
            }}
            placeholder="POL-12345"
            className={MONO_FIELD_CLASS}
          />
        </div>
      </div>
    </>
  );
}
