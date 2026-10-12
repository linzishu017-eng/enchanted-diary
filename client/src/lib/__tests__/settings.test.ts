import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../settings';

beforeEach(() => localStorage.clear());

describe('settings', () => {
  it('defaults to pause-to-submit and reviewing only unsure readings', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.autoSubmit).toBe(true);
    expect(DEFAULT_SETTINGS.review).toBe('unsure');
  });

  it('round-trips and ignores corrupt values', () => {
    saveSettings({ autoSubmit: true, review: 'always', accessCode: 'x' });
    expect(loadSettings()).toEqual({ autoSubmit: true, review: 'always', accessCode: 'x' });
    saveSettings({ autoSubmit: false, review: 'unsure', accessCode: '' });
    expect(loadSettings().autoSubmit).toBe(false);
    localStorage.setItem('enchanted-diary:settings', '{"autoSubmit":"yes","review":"sometimes"}');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    localStorage.setItem('enchanted-diary:settings', 'not json');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
});
