import { createRoot } from 'react-dom/client';
import App from './App.js';
import ErrorScreen from './components/ErrorScreen.js';
import { applyTextSize } from './prefs.js';
import './styles.css';

applyTextSize();

const root = document.getElementById('root');
if (root === null) throw new Error('root element missing');
createRoot(root).render(
  <ErrorScreen>
    <App />
  </ErrorScreen>,
);

// It receives what other apps share, so it has to be there before notifications are ever turned on.
void navigator.serviceWorker.register('/service-worker.js');
