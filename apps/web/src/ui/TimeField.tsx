import { useEffect, useState } from 'react';
import { formatPrecise, parsePrecise } from './format';

interface Props {
  value: number | null;
  onChange: (v: number | null) => void;
  nullable: boolean;
  max?: number;
}

/** Pole na čas v tvare m:ss.mmm, potvrdí sa Enterom alebo opustením. */
export function TimeField({ value, onChange, nullable, max }: Props) {
  const [text, setText] = useState(formatPrecise(value));
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(formatPrecise(value)); setBad(false); }, [value]);

  const commit = () => {
    const v = parsePrecise(text);
    if (v === undefined || (v === null && !nullable) || (v !== null && max !== undefined && v > max)) {
      setBad(true);
      return;
    }
    setBad(false);
    if (v !== value) onChange(v);
  };

  return (
    <input
      type="text"
      className="mono"
      value={text}
      placeholder="nenastavené"
      aria-invalid={bad}
      style={bad ? { borderColor: 'var(--err)' } : undefined}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') commit(); }}
    />
  );
}
