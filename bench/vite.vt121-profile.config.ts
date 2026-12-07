import { defineConfig } from 'vite';

const expressions = {
  '/src/presets/preset.ts': [
    ['jsonParse', 'JSON.parse(text)'],
    ['schemaValidation', 'validatePreset(value)'],
  ],
  '/src/presets/importUndo.ts': [
    ['snapshot', 'parsePresetDocument(JSON.stringify(getDocument()))'],
  ],
  '/src/ui/app.ts': [
    ['applyConfig', 'rendererPort?.applyConfig(cloneConfig(next))'],
    ['uiSynchronization', 'renderLabControls(config)'],
  ],
  '/src/ui/controls/presetFile.ts': [
    ['fileRead', 'file.text()'],
  ],
  '/src/ui/controls/controlBindings.ts': [
    ['importTransaction', 'session.importText(owner, text)'],
    ['undoRestoration', 'session.undo(owner)'],
  ],
} as const;

// Opt-in diagnostic transform of the candidate only. Timings are inclusive.
export default defineConfig({
  plugins: [{
    name: 'vt121-phase-timing',
    enforce: 'pre',
    transform(source, id) {
      const path = id.replaceAll('\\', '/');
      const file = Object.keys(expressions).find(key => path.endsWith(key)) as keyof typeof expressions | undefined;
      if (!file) return;
      for (const [phase, expression] of expressions[file]) {
        if (!source.includes(expression)) throw new Error('Missing VT121 profile expression for ' + phase);
        source = source.replaceAll(expression,
          'globalThis.vt121Measure("' + phase + '", () => ' + expression + ')');
      }
      return source;
    },
  }],
});
