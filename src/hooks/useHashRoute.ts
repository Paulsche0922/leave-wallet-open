import { useEffect, useState } from 'react';

export type Route =
  | 'wallet' | 'requests' | 'nightout' | 'swaps' | 'calendar' | 'calculator' | 'views' | 'schedule' | 'review'
  | 'roster' | 'separation' | 'import' | 'history' | 'carryover' | 'punish' | 'admin'
  | 'rules' | 'mapping' | 'duty' | 'activate' | 'people' | 'daily' | 'away' | 'news' | 'returns' | 'home';

const ROUTES: Route[] = [
  'wallet', 'requests', 'nightout', 'swaps', 'calendar', 'calculator', 'views', 'schedule', 'review',
  'roster', 'separation', 'import', 'history', 'carryover', 'punish', 'admin',
  'rules', 'mapping', 'duty', 'activate', 'people', 'daily', 'away', 'news', 'returns', 'home',
];

function parse(): { route: Route; param: string | null } {
  const [r, p] = window.location.hash.replace(/^#\/?/, '').split('/');
  return { route: (ROUTES as string[]).includes(r) ? (r as Route) : 'home', param: p ? decodeURIComponent(p) : null };
}

export function useHashRoute() {
  const [state, setState] = useState(parse);
  useEffect(() => {
    const on = () => setState(parse());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return state;
}

export function go(route: Route, param?: string) {
  window.location.hash = `#/${route}${param ? `/${encodeURIComponent(param)}` : ''}`;
}
