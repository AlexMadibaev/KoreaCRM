import { createRoot } from 'react-dom/client';
import { App } from './app';
import { WebPosEntry } from './web-pos-entry';
import { webPosLaunchToken } from './web-pos-launch';
import '../../../packages/ui/src/tokens.css';
import '../../../packages/ui/src/components.css';
import './style.css';
import './premium.css';
import './pos-redesign.css';
import './pos-workspace.css';
import '@fontsource/oswald/400.css';
import '@fontsource/oswald/500.css';
import '@fontsource/oswald/600.css';
import '@fontsource/oswald/700.css';
// The cashier screen styles come last so they win over the older global element rules.
import './cloud-pos.css';
import './mobile-pos.css';

const launchToken = import.meta.env.VITE_MOBILE_POS === 'true' ? webPosLaunchToken(window.location.hash) : null;
if (launchToken) {
  // Erase the one-time ticket before rendering or loading application data.
  const cleanUrl = new URL(window.location.href);
  cleanUrl.hash = '';
  cleanUrl.searchParams.delete('open');
  window.history.replaceState(null, '', `${cleanUrl.pathname}${cleanUrl.search}`);
  sessionStorage.removeItem('accessToken');
}
createRoot(document.getElementById('root')!).render(launchToken ? <WebPosEntry launchToken={launchToken} /> : <App />);
