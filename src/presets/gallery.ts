import { cloneConfig, DEFAULT_CONFIG, type LabConfig, type PresetDocument } from './preset.ts';

interface Showcase {
  readonly document: PresetDocument;
  readonly description: string;
}

function item(
  name: string,
  description: string,
  mode: LabConfig['mode'],
  simulation: Partial<LabConfig['simulation']>,
  rendering: LabConfig['rendering'],
  distance: number,
): Showcase {
  const config = cloneConfig(DEFAULT_CONFIG);
  config.mode = mode;
  Object.assign(config.simulation, simulation);
  config.rendering = rendering;
  config.camera.distance = distance;
  return { document: { schemaVersion: 2, app: '3D-WEB-05', name, config }, description };
}

export const SHOWCASE_PRESETS: readonly Showcase[] = [
  item('Solar Vortex', 'Dòng xoáy nhanh, lõi cam', 'vortex',
    {particleCount: 30000, spawnRadius: 15, speed: 1.85, particleSize: 1.4, lifetime: 8},
    {backgroundColor: '#170e0d', particleColor: '#ff9a51', opacity: .76, additiveBlend: true}, 49),
  item('Cyber Nebula', 'Đám hạt rộng, chuyển động chậm', 'vortex',
    {particleCount: 48000, spawnRadius: 27, speed: .45, particleSize: 2.1, lifetime: 12},
    {backgroundColor: '#101026', particleColor: '#b99bff', opacity: .32, additiveBlend: true}, 84),
  item('Supernova Core', 'Lõi nén, vòng đời ngắn', 'attractor',
    {particleCount: 12000, spawnRadius: 5, speed: 2.3, particleSize: 2.6, lifetime: 1.6},
    {backgroundColor: '#150c14', particleColor: '#ffc2a2', opacity: .55, additiveBlend: true}, 25),
  item('Deep Abyss', 'Trường sâu, hạt xanh mảnh', 'attractor',
    {particleCount: 24000, spawnRadius: 20, speed: .7, particleSize: 1.1, lifetime: 14},
    {backgroundColor: '#050d17', particleColor: '#4ad3ac', opacity: .58, additiveBlend: false}, 68),
  item('Minimal Blueprint', 'Mật độ thấp, nét rõ', 'vortex',
    {particleCount: 2600, spawnRadius: 12, speed: 1.1, particleSize: 1.5, lifetime: 5},
    {backgroundColor: '#111c23', particleColor: '#badeff', opacity: .93, additiveBlend: false}, 47),
];
