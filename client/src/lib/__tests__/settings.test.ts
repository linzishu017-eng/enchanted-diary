import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../settings';

beforeEach(() => localStorage.clear());

describe('settings', () => {
  it('defaults to pause-to-submit after 3 seconds, with no read-back step', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.autoSubmit).toBe(true);
    expect(DEFAULT_SETTINGS.pauseMs).toBe(3000);
    expect(DEFAULT_SETTINGS.review).toBe('never');
  });

  it('round-trips and ignores corrupt values', () => {
    saveSettings({ autoSubmit: true, pauseMs: 5000, review: 'always', accessCode: 'x' });
    expect(loadSettings()).toEqual({ autoSubmit: true, pauseMs: 5000, review: 'always', accessCode: 'x' });
    saveSettings({ autoSubmit: false, pauseMs: 2000, review: 'unsure', accessCode: '' });
    expect(loadSettings()).toMatchObject({ autoSubmit: false, pauseMs: 2000, review: 'unsure' });
    localStorage.setItem('enchanted-diary:settings:v2', '{"autoSubmit":"yes","review":"sometimes","pauseMs":1}');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    localStorage.setItem('enchanted-diary:settings:v2', 'not json');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps a turned-off pause-to-submit for visitors who saved settings before the pause length existed', () => {
    localStorage.setItem('enchanted-diary:settings:v2', '{"autoSubmit":false,"review":"never","accessCode":""}');
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, autoSubmit: false });
  });

  it('ignores choices saved under the old defaults', () => {
    localStorage.setItem('enchanted-diary:settings', '{"autoSubmit":false,"review":"unsure"}');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
});
