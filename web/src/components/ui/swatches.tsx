import { useId } from 'react';
import { cn } from '@/lib/cn';
import { TAG_CLASS, TAG_COLORS } from '@/lib/colors';
import { useT } from '@/lib/i18n';

/** The nine colours of the app, to choose one: an avatar, a status, a priority. */
export function Swatches({
  label,
  value,
  onChange,
  className,
}: {
  label: string;
  value: string;
  onChange: (color: string) => void;
  className?: string;
}) {
  const t = useT('settings.account');
  const group = useId();
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex flex-wrap gap-1.5', className)}>
      {TAG_COLORS.map((k) => (
        <label key={k} title={t(`colors.${k}`)} className="relative cursor-pointer">
          <input
            type="radio"
            name={group}
            aria-label={t(`colors.${k}`)}
            checked={value === k}
            onChange={() => onChange(k)}
            className="peer sr-only"
          />
          <span
            className={cn(
              TAG_CLASS[k],
              'block size-6 rounded-md shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-shadow duration-100 hover:shadow-[inset_0_0_0_1px_var(--color-faint)] peer-checked:shadow-[0_0_0_2px_var(--color-paper),0_0_0_4px_var(--color-blue)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-blue',
            )}
          />
        </label>
      ))}
    </div>
  );
}
