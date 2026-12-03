/**
 * Read JSON consistently in both the DOM build and Worker-aware lint project.
 * This is an untrusted transport boundary; callers still validate status/shape.
 */
export async function readBasicJson<T>(response: Response): Promise<T> {
  const value: unknown = await response.json();
  return value as T;
}
