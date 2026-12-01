import jsxA11y from 'eslint-plugin-jsx-a11y';
import tseslint from 'typescript-eslint';

export default [
  { ignores: ['node_modules/**', 'storybook-static/**', 'coverage/**'] },
  ...tseslint.configs.recommended,
  jsxA11y.flatConfigs.recommended,
];
