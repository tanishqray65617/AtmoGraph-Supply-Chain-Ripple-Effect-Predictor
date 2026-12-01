import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import DemoPage from './pages/DemoPage';
import './index.css';

const pathname = window.location.pathname.replace(/\/+$/, '');
const isDemoRoute = pathname === '/demo' || window.location.search.includes('demo=1');

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    {isDemoRoute ? <DemoPage /> : <App />}
  </React.StrictMode>
);
