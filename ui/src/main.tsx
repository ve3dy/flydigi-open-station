import React from 'react';
import ReactDOM from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import '@fontsource-variable/instrument-sans';
import '@fontsource-variable/geist-mono';
import './styles/tokens.css';
import './styles/app.css';
import { App } from './App';

const rootEl = document.getElementById('root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <MotionConfig reducedMotion="user" transition={{ type: 'spring', duration: 0.35, bounce: 0 }}>
        <App />
      </MotionConfig>
    </React.StrictMode>,
  );
}
