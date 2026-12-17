import { createRoot } from 'react-dom/client';
import App from './App';
import '../../assets/styles.css';

void chrome.tabs
  .getCurrent()
  .then((tab) => {
    if (tab) document.documentElement.dataset.popupTab = '';
  })
  .catch(() => {});

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
