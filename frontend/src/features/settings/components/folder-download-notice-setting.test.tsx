import { describe, expect, it, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FolderDownloadNoticeSetting } from './folder-download-notice-setting';

const KEY = 'opndrive-folder-download-notice-dismissed';
const toggle = () => screen.getByRole('switch', { name: 'Explain before downloading a folder' });

beforeEach(() => {
  localStorage.clear();
});

describe('the folder download explanation setting', () => {
  it('is on until the explanation is dismissed', () => {
    render(<FolderDownloadNoticeSetting />);

    expect(toggle().getAttribute('aria-checked')).toBe('true');
  });

  it('shows that it was dismissed', async () => {
    localStorage.setItem(KEY, 'true');

    render(<FolderDownloadNoticeSetting />);

    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('false'));
  });

  it('brings the explanation back', async () => {
    localStorage.setItem(KEY, 'true');
    render(<FolderDownloadNoticeSetting />);
    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('false'));

    fireEvent.click(toggle());

    expect(toggle().getAttribute('aria-checked')).toBe('true');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('turns it off', () => {
    render(<FolderDownloadNoticeSetting />);

    fireEvent.click(toggle());

    expect(localStorage.getItem(KEY)).toBe('true');
  });
});
