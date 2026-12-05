import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import '@shadow-mind/ui/ai-configuration.css';

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
