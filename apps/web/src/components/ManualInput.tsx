import { useState } from 'react';
import { LIMITS, textSchema } from '@shadow-mind/shared';
export function ManualInput({
  disabled,
  onSubmit,
}: {
  disabled: boolean;
  onSubmit: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState('');
  return (
    <form
      className="form-stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && textSchema.safeParse(text).success)
          void onSubmit(text.trim()).then((accepted) => {
            if (accepted) setText('');
          });
      }}
    >
      <label htmlFor="practice-input">Practice question</label>
      <textarea
        id="practice-input"
        value={text}
        disabled={disabled}
        maxLength={LIMITS.maxTextChars}
        onChange={(event) => setText(event.target.value)}
        rows={4}
        placeholder="What would you like to understand or practice?"
        aria-describedby="input-help"
      />
      <div className="input-footer">
        <small id="input-help" className="muted">
          Only this submitted text is sent to the AI provider. {text.length}/{LIMITS.maxTextChars}
        </small>
        <button
          className="primary"
          type="submit"
          disabled={disabled || !textSchema.safeParse(text).success}
        >
          Ask for guidance
        </button>
      </div>
    </form>
  );
}
