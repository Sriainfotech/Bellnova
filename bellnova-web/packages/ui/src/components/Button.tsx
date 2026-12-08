import type { ButtonHTMLAttributes } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** primary: the main action; secondary: outline; ghost: low emphasis; danger: destructive. */
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  /** A square button holding only an icon. Give it an aria-label. */
  iconOnly?: boolean;
};

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: '',
  secondary: 'btn-secondary',
  ghost: 'btn-ghost',
  danger: 'btn-danger',
};

/** A button that is a real <button> (keyboard and screen-reader friendly). Defaults to type="button". */
export function Button({
  variant = 'primary',
  size = 'md',
  iconOnly = false,
  type = 'button',
  className,
  ...rest
}: ButtonProps) {
  const classes = [
    'btn',
    VARIANT_CLASS[variant],
    size === 'sm' ? 'btn-sm' : '',
    iconOnly ? 'btn-icon' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return <button type={type} className={classes} {...rest} />;
}
