"use client";

import { Plus, Tag, X } from "lucide-react";
import { GLASS_INPUT_CLASS } from "@/components/ui";
import { MAX_TAGS_PER_ITEM, MAX_TAG_LENGTH } from "@/types/vault";

export interface TagEditorProps {
  tags: string[];
  tagDraft: string;
  suggestedTags: string[];
  onTagDraftChange: (value: string) => void;
  onAddTags: (raw: string) => void;
  onRemoveTag: (tag: string) => void;
}

export function TagEditor({
  tags,
  tagDraft,
  suggestedTags,
  onTagDraftChange,
  onAddTags,
  onRemoveTag,
}: TagEditorProps) {
  return (
    <div id="tag-editor" className="min-w-0 space-y-2">
      <div className="flex items-center justify-between">
        <label
          htmlFor="input-tag-draft"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary"
        >
          <Tag className="h-3.5 w-3.5 text-brand-text" />
          <span>תגיות (אופציונלי)</span>
        </label>
        <span className="text-caption text-ink-muted tabular-nums">
          {tags.length}/{MAX_TAGS_PER_ITEM}
        </span>
      </div>

      {tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex h-8 items-center gap-0.5 rounded-full bg-brand-soft pr-3 pl-0.5 text-xs font-semibold text-brand-text"
            >
              <span>#{tag}</span>
              <button
                type="button"
                aria-label={`הסר תגית ${tag}`}
                onClick={() => onRemoveTag(tag)}
                className="-my-1.5 flex h-11 w-11 items-center justify-center rounded-full hover:bg-brand-solid hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      {tags.length < MAX_TAGS_PER_ITEM && (
        <div className="flex gap-2">
          <input
            id="input-tag-draft"
            type="text"
            maxLength={MAX_TAG_LENGTH}
            value={tagDraft}
            onChange={(e) => onTagDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                e.stopPropagation();
                if (tagDraft.trim()) {
                  onAddTags(tagDraft);
                }
              }
            }}
            placeholder="למשל: מתנה, ילדים, רכב"
            className={`${GLASS_INPUT_CLASS} flex-1`}
          />
          <button
            id="add-tag-button"
            type="button"
            disabled={!tagDraft.trim()}
            onClick={() => onAddTags(tagDraft)}
            className="compact-hit inline-flex h-11 shrink-0 items-center text-xs font-semibold text-brand-text disabled:opacity-disabled"
          >
            <span className="compact-visual inline-flex h-9 items-center gap-1 rounded-full border border-brand/30 bg-brand-soft px-4 transition-colors duration-fast ease-house hover:bg-brand-solid hover:text-white">
              <Plus className="h-3.5 w-3.5" />
              <span>הוסף</span>
            </span>
          </button>
        </div>
      )}

      {tags.length < MAX_TAGS_PER_ITEM && suggestedTags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-caption text-ink-muted">בחירה מהירה:</span>
          {suggestedTags.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => onAddTags(suggestion)}
              className="compact-hit min-h-11 text-xs font-medium text-ink-secondary"
            >
              <span className="compact-visual inline-flex h-8 items-center rounded-full border border-hairline bg-card/80 px-3 transition-colors duration-fast ease-house hover:border-brand hover:bg-brand-soft hover:text-brand-text">
                + {suggestion}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
