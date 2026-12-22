// Connections is served with looser headers than the rest, so that it can hold
// Plaid's window. A page keeps the headers it was loaded with, so going in or
// out loads the page again.
const loose = (path: string) => /^\/connections\/?$/.test(path);
const loaded = loose(window.location.pathname);

/** For a route's `beforeLoad`: never resolves when the page is loading again. */
export function crossBoundary(location: {
  pathname: string;
  publicHref: string;
}) {
  if (loose(location.pathname) === loaded) return;
  window.location.assign(location.publicHref);
  return new Promise<never>(() => {});
}
