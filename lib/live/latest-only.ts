/**
 * Request sequencing: wraps a loader so that only the newest call's result is
 * shown. An older response that arrives late is dropped, so it can never
 * overwrite newer data. Each call resolves to whether its own load succeeded.
 */
export function latestOnly<T>(
  onResult: (value: T) => void,
  onError: (error: unknown) => void = () => {},
): (load: () => Promise<T>) => Promise<boolean> {
  let newest = 0;
  return async (load) => {
    const call = ++newest;
    try {
      const value = await load();
      if (call === newest) onResult(value);
      return true;
    } catch (error) {
      if (call === newest) onError(error);
      return false;
    }
  };
}
