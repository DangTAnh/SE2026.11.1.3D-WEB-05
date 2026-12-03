const SAMPLE_LIMIT = 60;

type Sample = number | null;

export function createSparkline(path: SVGPathElement) {
  const samples: Sample[] = [];
  return {
    clear(): void {
      samples.length = 0;
      path.removeAttribute('d');
    },
    sample(raw: Sample): void {
      const value = raw !== null && Number.isFinite(raw) && raw >= 0 ? raw : null;
      samples.push(value);
      if (samples.length > SAMPLE_LIMIT) samples.shift();

      const valid = samples.filter((sample): sample is number => sample !== null);
      const low = Math.min(...valid);
      const span = Math.max(...valid) - low;
      const commands: string[] = [];
      samples.forEach((sample, index) => {
        if (sample === null) return;
        const x = 96 * (SAMPLE_LIMIT - samples.length + index) / (SAMPLE_LIMIT - 1);
        const y = span === 0 ? 11 : 20 - 18 * ((sample - low) / span);
        const continuing = index > 0 && samples[index - 1] !== null;
        commands.push(`${continuing ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`);
        if (!continuing && samples[index + 1] == null) {
          commands.push(`l${x < 95 ? '1' : '-1'} 0`);
        }
      });
      path.setAttribute('d', commands.join(' '));
    },
  };
}
