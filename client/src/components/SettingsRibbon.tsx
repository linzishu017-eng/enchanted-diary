import { AnimatePresence, motion } from 'framer-motion';
import { useId } from 'react';
import { PAUSE_CHOICES_MS, type DiarySettings, type ReviewPolicy } from '../lib/settings';

interface Props {
  open: boolean;
  onOpenChange(open: boolean): void;
  settings: DiarySettings;
  onChange(patch: Partial<DiarySettings>): void;
  /** Show the passphrase field (the server asked for one). */
  needsAccessCode: boolean;
}

const REVIEW_CHOICES: Array<[ReviewPolicy, string]> = [
  ['unsure', 'when it is unsure'],
  ['always', 'always'],
  ['never', 'never'],
];

/** A ribbon bookmark at the head of the page; tucked behind it is a slip of settings. */
export function SettingsRibbon({ open, onOpenChange, settings, onChange, needsAccessCode }: Props) {
  const id = useId();
  return (
    <>
      <button
        type="button"
        className="ribbon absolute top-0 left-5 z-30"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        aria-controls={id}
        aria-label="Diary settings"
        title="Settings"
      />
      <AnimatePresence>
        {open && (
          <motion.div
            id={id}
            role="dialog"
            aria-label="Diary settings"
            className="settings-slip absolute top-9 left-3 z-30"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.35 } }}
            exit={{ opacity: 0, y: -4, transition: { duration: 0.25 } }}
            onKeyDown={(event) => event.key === 'Escape' && onOpenChange(false)}
          >
            <label className="settings-row">
              <input
                type="checkbox"
                checked={settings.autoSubmit}
                onChange={(event) => onChange({ autoSubmit: event.target.checked })}
              />
              <span>Give my handwriting to the diary when I pause</span>
            </label>

            {settings.autoSubmit && (
              <fieldset className="settings-row settings-row--column">
                <legend>Pause for</legend>
                <div className="flex flex-wrap gap-x-3">
                  {PAUSE_CHOICES_MS.map((ms) => (
                    <label key={ms} className="settings-choice">
                      <input
                        type="radio"
                        name={`${id}-pause`}
                        checked={settings.pauseMs === ms}
                        onChange={() => onChange({ pauseMs: ms })}
                      />
                      <span>{ms / 1000} seconds</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            <fieldset className="settings-row settings-row--column">
              <legend>Show me what the diary read</legend>
              <div className="flex flex-wrap gap-x-3">
                {REVIEW_CHOICES.map(([value, label]) => (
                  <label key={value} className="settings-choice">
                    <input
                      type="radio"
                      name={`${id}-review`}
                      checked={settings.review === value}
                      onChange={() => onChange({ review: value })}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            {(needsAccessCode || settings.accessCode) && (
              <label className="settings-row settings-row--column">
                <span>The word that opens this diary</span>
                <input
                  type="password"
                  className="settings-input"
                  value={settings.accessCode}
                  autoComplete="off"
                  onChange={(event) => onChange({ accessCode: event.target.value.trim() })}
                />
              </label>
            )}

            <div className="settings-foot">
              {/* Which build this device is running, to tell a stale cached copy from the latest one. */}
              <span className="settings-edition">edition {__BUILD_COMMIT__}</span>
              <button type="button" className="settings-close" onClick={() => onOpenChange(false)}>
                close
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
