import type { Preview } from '@storybook/react-vite';
import '../src/styles/bellnova.css';

const preview: Preview = {
  parameters: {
    layout: 'padded',
    // Every story is checked with axe; a violation fails the story in the Storybook UI.
    a11y: { test: 'error' },
  },
};

export default preview;
