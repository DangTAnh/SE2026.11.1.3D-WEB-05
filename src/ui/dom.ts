export function byId<T extends Element>(id: string): T {
  const element: Element | null = document.getElementById(id);
  if (!element) throw new Error(`Thiếu phần tử UI: ${id}`);
  return element as T;
}
