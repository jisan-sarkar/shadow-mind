export function privateServerOrigin(value: string): string {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.port ||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    (value !== url.origin && value !== `${url.origin}/`)
  )
    throw new Error('Invalid VITE_SERVER_ORIGIN');
  return url.origin;
}
