// Isolated presentation fixture: the real Cleaner Hub against the design-gallery fixtures (all /api calls answered in-page).
import React from 'react';
import { createRoot } from 'react-dom/client';
import { installDesignFetch, designIntegration } from '../../src/app/design/_parts/fixtures';
import { CleanerHub } from '../../src/components/bloom/cleaner';
import { applyDarkTheme } from '../../src/components/theme/dark-theme';
import '../../src/styles/bloom-theme.css';
import '../../src/styles/bloom-application.css';
import '../../src/styles/bloom-cleaner.css';
installDesignFetch();
createRoot(document.getElementById('root')!).render(<CleanerHub integration={designIntegration} />);
if (new URLSearchParams(location.search).has('dark')) setTimeout(() => applyDarkTheme(document, 'dark'), 300);
