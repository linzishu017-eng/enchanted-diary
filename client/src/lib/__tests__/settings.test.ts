import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../settings';

beforeEach(() => localStorage.clear());

describe('settings', () => {
  it('defaults to pause-to-submit with no read-back step', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.autoSubmit).toBe(true);
    expect(DEFAULT_SETTINGS.review).toBe('never');
  });

  it('round-trips and ignores corrupt values', () => {
    saveSettings({ autoSubmit: true, review: 'always', accessCode: 'x' });
    expect(loadSettings()).toEqual({ autoSubmit: true, review: 'always', accessCode: 'x' });
    saveSettings({ autoSubmit: false, review: 'unsure', accessCode: '' });
    expect(loadSettings()).toMatchObject({ autoSubmit: false, review: 'unsure' });
    localStorage.setItem('enchanted-diary:settings:v2', '{"autoSubmit":"yes","review":"sometimes"}');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    localStorage.setItem('enchanted-diary:settings:v2', 'not json');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('ignores choices saved under the old defaults', () => {
    localStorage.setItem('enchanted-diary:settings', '{"autoSubmit":false,"review":"unsure"}');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
});
