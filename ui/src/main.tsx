import React from 'react';
import ReactDOM from 'react-dom/client';
import { IconContext } from '@phosphor-icons/react';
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
      <IconContext.Provider value={{ size: 16, weight: 'regular' }}>
        <MotionConfig reducedMotion="user" transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}>
          <App />
        </MotionConfig>
      </IconContext.Provider>
    </React.StrictMode>,
  );
}
