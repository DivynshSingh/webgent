import { createRoot } from 'react-dom/client';
import { RecoilRoot } from 'recoil';
import { OptionsApp } from './OptionsApp.js';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <RecoilRoot>
      <OptionsApp />
    </RecoilRoot>
  );
}
