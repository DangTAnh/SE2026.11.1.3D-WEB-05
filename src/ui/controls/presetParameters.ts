import schema from '../../../docs/02-design/preset-schema-v2.schema.json' with { type: 'json' };
import type { LabConfig } from '../../presets/preset.ts';

const { simulation } = schema.properties.config.properties;
const { attractor, vortex } = schema.$defs;

export const simulationFields = {
  count: { ...simulation.properties.particleCount, multipleOf: 1 },
  speed: simulation.properties.speed,
  size: simulation.properties.particleSize,
};

export const strengthRanges = {
  attractor: attractor.properties.attractorStrength,
  vortex: vortex.properties.vortexStrength,
};

export const presetParameters = [
  { id: 'spawn-radius', label: 'Spawn radius (đơn vị)', range: simulation.properties.spawnRadius,
    read: (c: LabConfig) => c.simulation.spawnRadius, write: (c: LabConfig, v: number) => { c.simulation.spawnRadius = v; } },
  { id: 'lifetime', label: 'Lifetime (giây mô phỏng)', range: simulation.properties.lifetime,
    read: (c: LabConfig) => c.simulation.lifetime, write: (c: LabConfig, v: number) => { c.simulation.lifetime = v; } },
  { id: 'attractor-radius', label: 'Attractor radius (đơn vị)', mode: 'attractor', range: attractor.properties.attractorRadius,
    read: (c: LabConfig) => c.modes.attractor.attractorRadius, write: (c: LabConfig, v: number) => { c.modes.attractor.attractorRadius = v; } },
  { id: 'attractor-damping', label: 'Attractor damping', mode: 'attractor', range: attractor.properties.attractorDamping,
    read: (c: LabConfig) => c.modes.attractor.attractorDamping, write: (c: LabConfig, v: number) => { c.modes.attractor.attractorDamping = v; } },
  { id: 'vortex-damping', label: 'Vortex damping', mode: 'vortex', range: vortex.properties.vortexDamping,
    read: (c: LabConfig) => c.modes.vortex.vortexDamping, write: (c: LabConfig, v: number) => { c.modes.vortex.vortexDamping = v; } },
] as const;

export function parameterInputs(group: 'common' | 'mode'): string {
  return presetParameters.filter(field => ('mode' in field) === (group === 'mode')).map(field => {
    const { id, label, range: { minimum, maximum, multipleOf } } = field;
    return `
      <div id="${id}-field"${'mode' in field && field.mode === 'vortex' ? ' hidden' : ''}>
        <label for="${id}" class="field-label">${label}</label>
        <input class="preset-parameter" id="${id}" data-runtime-control type="number" inputmode="decimal"
          min="${minimum}" max="${maximum}" step="${multipleOf}" required aria-describedby="${id}-error">
        <p class="preset-parameter-error" id="${id}-error" role="alert"></p>
      </div>`;
  }).join('');
}
