import { useId } from 'react';
import type { InputHTMLAttributes } from 'react';

export type TextFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> & {
  label: string;
  /** Helper text shown under the field. */
  hint?: string;
  /** Replaces the hint and marks the field invalid. */
  error?: string;
  id?: string;
};

/** A labelled input. The label, hint and error are wired up for screen readers. */
export function TextField({ label, hint, error, id, ...input }: TextFieldProps) {
  const generated = useId();
  const inputId = id ?? generated;
  const helpId = `${inputId}-help`;
  const help = error ?? hint;
  return (
    <div className="field">
      <label htmlFor={inputId}>{label}</label>
      <input
        id={inputId}
        aria-describedby={help ? helpId : undefined}
        aria-invalid={error ? true : undefined}
        {...input}
      />
      {help ? (
        <span id={helpId} className={error ? 'hint hint-error' : 'hint'}>
          {help}
        </span>
      ) : null}
    </div>
  );
}
