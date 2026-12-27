import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import './video.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Layout grader for development (window.__grade); left out of production builds.
if (import.meta.env.DEV) void import('./dev/grade');
