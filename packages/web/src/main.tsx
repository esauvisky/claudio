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
