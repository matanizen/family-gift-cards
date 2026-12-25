import {
  cloneElement,
  isValidElement,
  useId,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";

/**
 * Shared RTL Liquid Glass input styling.
 * Always uses `text-base sm:text-sm` (16px on mobile) to prevent iOS Safari focus auto-zoom.
 */
export const GLASS_INPUT_CLASS =
  "block h-11 w-full min-w-0 max-w-full appearance-none rounded-control border border-hairline bg-card/80 px-3.5 text-base text-ink placeholder:text-ink-muted transition-colors duration-fast ease-house focus:border-brand focus:bg-card sm:text-sm";

export const GLASS_TEXTAREA_CLASS =
  "block w-full min-w-0 max-w-full rounded-control border border-hairline bg-card/80 p-3.5 text-base text-ink placeholder:text-ink-muted transition-colors duration-fast ease-house focus:border-brand focus:bg-card sm:text-sm";

export interface FormFieldProps {
  label: ReactNode;
  htmlFor?: string;
  required?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  className?: string;
  children: ReactNode;
}

/**
 * Label + hint/error wiring (issue #74): the error is announced
 * (role="alert") AND programmatically associated with the control —
 * the single child element gets aria-invalid + aria-describedby
 * pointing at the error (or hint) id, merged with any describedby
 * the caller already set. Ids derive from htmlFor when present.
 */
export function FormField({
  label,
  htmlFor,
  required,
  hint,
  error,
  className = "",
  children,
}: FormFieldProps) {
  const fallbackId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const baseId = htmlFor ?? `field-${fallbackId}`;
  const errorId = error ? `${baseId}-error` : undefined;
  const hintId = hint && !error ? `${baseId}-hint` : undefined;
  const describedBy = errorId ?? hintId;

  const control =
    describedBy && isValidElement(children)
      ? cloneElement(
          children as ReactElement<Record<string, unknown>>,
          {
            "aria-invalid": error ? true : undefined,
            "aria-describedby": [
              (children.props as Record<string, unknown>)[
                "aria-describedby"
              ],
              describedBy,
            ]
              .filter(Boolean)
              .join(" "),
          },
        )
      : children;

  return (
    <div className={className}>
      <label
        htmlFor={htmlFor}
        className="mb-1.5 block text-xs font-semibold text-ink-secondary"
      >
        {label}
        {required ? " *" : null}
      </label>
      {control}
      {hintId ? (
        <p id={hintId} className="mt-1 text-caption text-ink-muted">
          {hint}
        </p>
      ) : null}
      {errorId ? (
        <p
          id={errorId}
          role="alert"
          className="mt-1 text-xs font-medium text-danger"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function GlassInput({
  className = "",
  ...rest
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input className={`${GLASS_INPUT_CLASS} ${className}`.trim()} {...rest} />
  );
}

export function GlassTextarea({
  className = "",
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={`${GLASS_TEXTAREA_CLASS} ${className}`.trim()}
      {...rest}
    />
  );
}

export function GlassSelect({
  className = "",
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={`${GLASS_INPUT_CLASS} ${className}`.trim()} {...rest}>
      {children}
    </select>
  );
}
