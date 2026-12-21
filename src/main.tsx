import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { applyCachedOfficialHolidays, syncOfficialHolidays } from './services/officialHolidaySync';

applyCachedOfficialHolidays();

/** 政府日曆有新變動時重新整理畫面一次；平常沒有變動就不動 */
function Root() {
  const [version, setVersion] = useState(0);
  useEffect(() => { void syncOfficialHolidays().then((changed) => { if (changed) setVersion((v) => v + 1); }); }, []);
  return <App key={version} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
