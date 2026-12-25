import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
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

export function FormField({
  label,
  htmlFor,
  required,
  hint,
  error,
  className = "",
  children,
}: FormFieldProps) {
  return (
    <div className={className}>
      <label
        htmlFor={htmlFor}
        className="mb-1.5 block text-xs font-semibold text-ink-secondary"
      >
        {label}
        {required ? " *" : null}
      </label>
      {children}
      {hint && !error ? (
        <p className="mt-1 text-caption text-ink-muted">{hint}</p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1 text-xs font-medium text-danger">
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
