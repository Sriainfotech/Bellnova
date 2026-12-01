import { useId } from 'react';
import type { TextareaHTMLAttributes } from 'react';

export type TextAreaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'> & {
  label: string;
  hint?: string;
  error?: string;
  id?: string;
};

/** A labelled multi-line input (for example a reason). Label, hint and error are wired for screen readers. */
export function TextArea({ label, hint, error, id, ...input }: TextAreaProps) {
  const generated = useId();
  const inputId = id ?? generated;
  const helpId = `${inputId}-help`;
  const help = error ?? hint;
  return (
    <div className="field">
      <label htmlFor={inputId}>{label}</label>
      <textarea
        id={inputId}
        rows={3}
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
