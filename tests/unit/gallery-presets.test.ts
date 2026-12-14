import { expect, test } from 'vitest';
import { parsePresetDocument, serializePresetDocument, type PresetDocument } from '../../src/presets/preset.ts';
import { awaitingStudio } from '../support/studioDependency.ts';

test.skipIf(awaitingStudio)('every Studio showcase is a distinct, strictly round-trippable v2 document (#138)', async () => {
  const path = '../../src/presets/gallery.ts';
  const { SHOWCASE_PRESETS }: { SHOWCASE_PRESETS: { document: PresetDocument }[] } = await import(path);
  const names = new Set<string>();
  for (const { document } of SHOWCASE_PRESETS) {
    const name = document.name?.trim() ?? '';
    expect(name).not.toBe('');
    expect(names.has(name), name).toBe(false);
    names.add(name);
    const parsed = parsePresetDocument(JSON.stringify(document));
    expect(parsed, name).toStrictEqual(document);
    const exported = serializePresetDocument(parsed);
    expect(parsePresetDocument(exported), name).toStrictEqual(document);
    expect(serializePresetDocument(parsePresetDocument(exported))).toBe(exported);

    // Runtime effects must never leak into an exported v2 rendering section.
    const invalid = structuredClone(document);
    Object.assign(invalid.config.rendering, { bloomEnabled: true });
    expect(() => parsePresetDocument(JSON.stringify(invalid)), name).toThrow();
    expect(() => serializePresetDocument(invalid), name).toThrow();
  }
  expect(names.size).toBeGreaterThanOrEqual(5);
  expect(names.size).toBeLessThanOrEqual(6);
});
