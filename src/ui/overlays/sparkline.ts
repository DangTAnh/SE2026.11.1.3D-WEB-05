const SAMPLE_LIMIT = 60;

type Sample = number | null;

/**
 * History of status polls. A missing reading breaks the line and still
 * occupies its original time slot. The minimum span limits magnification.
 */
export function createSparkline(path: SVGPathElement, minimumSpan: number) {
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
      if (!valid.length) {
        path.removeAttribute('d');
        return;
      }
      const low = Math.min(...valid);
      const high = Math.max(...valid);
      const observedSpan = high - low;
      const center = low + observedSpan / 2;
      const span = Math.max(observedSpan, minimumSpan, high * 0.05);
      const commands: string[] = [];
      samples.forEach((sample, index) => {
        if (sample === null) return;
        const x = 96 * (SAMPLE_LIMIT - samples.length + index) / (SAMPLE_LIMIT - 1);
        const y = Math.max(2, Math.min(20, 11 - 18 * ((sample - center) / span)));
        const continuing = index > 0 && samples[index - 1] !== null;
        commands.push(`${continuing ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`);
        if (!continuing && samples[index + 1] == null) commands.push(`l${x < 95 ? '1' : '-1'} 0`);
      });
      path.setAttribute('d', commands.join(' '));
    },
  };
}
