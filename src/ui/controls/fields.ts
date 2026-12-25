import presetSchema from '../../../docs/02-design/preset-schema-v2.schema.json';

interface NumericField {
  readonly minimum: number;
  readonly maximum: number;
  readonly multipleOf: number;
}

const properties = presetSchema.properties.config.properties;
export const visualFields = {
  opacity: properties.rendering.properties.opacity,
  distance: properties.camera.properties.distance,
};

export function rangeField(id: string, label: string, field: NumericField, requiresRenderer = true): string {
  return `<div class="range-field">
    <label for="${id}" class="field-label">${label}<output id="${id}-value" for="${id}"></output></label>
    <input id="${id}" ${requiresRenderer ? 'data-runtime-control' : ''} type="range" min="${field.minimum}" max="${field.maximum}" step="${field.multipleOf}">
  </div>`;
}
