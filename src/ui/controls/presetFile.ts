import { CommittedPresetError } from '../../presets/importUndo.ts';

/** Shared by the actual file input and controlled deferred-promise tests. */
export function createPresetFileReader(
  importText: (text: string) => void,
  notify: (message: string, tone?: 'error' | 'info') => void,
) {
  let request = 0;
  return {
    invalidate(): void { request++; },
    async read(file: Pick<File, 'size' | 'text'>): Promise<boolean> {
      // A new selection owns intent even if its size or contents are invalid.
      const id = ++request;
      const isCurrent = (): boolean => id === request;
      try {
        if (file.size === 0) throw new Error('Tệp preset rỗng.');
        if (file.size > 1_000_000) throw new Error('Tệp preset vượt quá giới hạn 1 MB.');
        const text = await file.text();
        if (!isCurrent()) return false;
        importText(text);
        if (isCurrent()) notify('Đã nhập preset hợp lệ.');
      } catch (error) {
        if (!isCurrent()) return false;
        notify(
          error instanceof Error ? error.message : 'Không thể đọc preset.',
          error instanceof CommittedPresetError ? 'info' : 'error',
        );
      }
      return isCurrent();
    },
  };
}
